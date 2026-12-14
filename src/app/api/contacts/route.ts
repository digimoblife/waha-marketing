import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { sanitizePhone, phoneToJid, normalizeJid, jidToPhone } from '@/lib/phone';
import { waha } from '@/lib/waha';
import { createLog } from '@/lib/logger';
import {
  CONTACT_TYPE_LABEL,
  contactTypeWhere,
  effectiveContactType,
  parseContactType,
  parseLeadStatus,
  resolveContactTypeChange,
} from '@/lib/contact-type';
import { getViewer } from '@/lib/workspace';

export const dynamic = 'force-dynamic';

// GET all contacts
export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const search = searchParams.get('q') || '';
    const tag = searchParams.get('tag') || '';
    const category = searchParams.get('category') || '';
    const isMerchant = searchParams.get('isMerchant') === 'true';
    const type = parseContactType(searchParams.get('type'));
    const leadStatus = parseLeadStatus(searchParams.get('leadStatus'));

    // Operator hanya melihat daftar kontak workspace-nya: Support tidak membuka Database Outreach,
    // Outreach tidak membuka Database Merchant.
    const viewer = await getViewer(req);
    if (!viewer) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    if (viewer.role !== 'ADMIN' && type) {
      const forbidden = viewer.workspace === 'SUPPORT' ? 'LEAD' : 'MERCHANT';
      if (type === forbidden) return NextResponse.json({ contacts: [] });
    }

    const where: any = {};
    const and: any[] = [];
    if (type) and.push(contactTypeWhere(type));
    if (leadStatus) and.push({ leadStatus });
    if (and.length) where.AND = and;
    if (search) {
      const text = { contains: search, mode: 'insensitive' as const };
      where.OR = [
        { name: text },
        { phone: { contains: search } },
        { pushName: text },
        { storeName: text },
        { businessCategory: text },
        { address: text },
        { email: text },
        { leadSource: text },
      ];
      // Nomor diketik "0812..." tetapi tersimpan "62812...": cari juga bentuk ternormalisasi.
      const digits = search.replace(/\D/g, '');
      if (digits.length >= 3 && digits.length >= search.replace(/[\s+()-]/g, '').length) {
        const normalized = digits.startsWith('0') ? `62${digits.slice(1)}` : digits;
        if (normalized !== search) where.OR.push({ phone: { contains: normalized } });
      }
    }
    if (tag) {
      where.tags = { contains: tag };
    }
    if (category) {
      where.businessCategory = { contains: category };
    }
    if (isMerchant) {
      where.storeName = { not: null };
    }

    const contacts = await prisma.contact.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      take: Math.min(Math.max(Number(searchParams.get('limit')) || 200, 1), 200),
    });

    return NextResponse.json({ contacts });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// POST create contact or sync from WAHA
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    // Check if request is to sync from WAHA
    if (body.action === 'sync') {
      const wahaContacts = await waha.fetchAllContacts();
      let createdCount = 0;

      for (const c of wahaContacts) {
        if (!c.id || c.id.endsWith('@g.us') || c.id.endsWith('@lid')) continue;
        const normalizedJid = normalizeJid(c.id);
        const phone = sanitizePhone(jidToPhone(normalizedJid));
        if (!phone) continue;

        const canonicalJid = phoneToJid(phone);
        const existing = await prisma.contact.findFirst({
          where: { OR: [{ jid: canonicalJid }, { phone }] },
        });

        if (existing) {
          await prisma.contact.update({
            where: { id: existing.id },
            data: {
              jid: canonicalJid,
              name: c.name || undefined,
              pushName: c.pushname || undefined,
            },
          });
        } else {
          await prisma.contact.create({
            data: {
              phone,
              jid: canonicalJid,
              name: c.name || c.pushname || phone,
              pushName: c.pushname || null,
              isWAUser: true,
            },
          });
        }
        createdCount++;
      }

      return NextResponse.json({ ok: true, synced: createdCount });
    }

    // Manual single contact creation
    const {
      name,
      phone: rawPhone,
      tags,
      notes,
      storeName,
      businessCategory,
      email,
      accountCreatedAt,
      address,
    } = body;
    const phone = sanitizePhone(rawPhone);
    if (!phone) {
      return NextResponse.json({ error: 'Nomor telepon tidak valid' }, { status: 400 });
    }

    const jid = phoneToJid(phone);

    const existingContact = await prisma.contact.findUnique({ where: { jid } });
    const typeChange = resolveContactTypeChange(existingContact, {
      // Kontak baru dengan Nama Toko otomatis MERCHANT; tanpa itu tetap UNKNOWN kecuali diminta.
      contactType:
        body.contactType !== undefined
          ? body.contactType
          : !existingContact && storeName
          ? 'MERCHANT'
          : undefined,
      leadStatus: body.leadStatus,
      leadSource: body.leadSource,
      storeName,
    });
    if (!typeChange.ok) {
      return NextResponse.json({ error: typeChange.error }, { status: 400 });
    }

    // Check if number exists on WhatsApp via WAHA
    const check = await waha.checkNumberExists(phone);

    const contact = await prisma.contact.upsert({
      where: { jid },
      create: {
        ...typeChange.data,
        phone,
        jid,
        name: name || storeName || phone,
        storeName: storeName || null,
        businessCategory: businessCategory || null,
        email: email || null,
        accountCreatedAt: accountCreatedAt || null,
        address: address || null,
        isWAUser: check.exists,
        tags: tags || null,
        notes: notes || null,
      },
      update: {
        name: name || undefined,
        storeName: storeName || undefined,
        businessCategory: businessCategory || undefined,
        email: email || undefined,
        accountCreatedAt: accountCreatedAt || undefined,
        address: address || undefined,
        tags: tags || undefined,
        notes: notes || undefined,
        isWAUser: check.exists,
        ...typeChange.data,
      },
    });

    return NextResponse.json({ contact, existsOnWhatsApp: check.exists });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// PATCH update contact name / tags / merchant details
export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json();
    const {
      jid: rawJid,
      name,
      tags,
      notes,
      storeName,
      businessCategory,
      email,
      accountCreatedAt,
      address,
    } = body;

    if (!rawJid) {
      return NextResponse.json({ error: 'jid is required' }, { status: 400 });
    }

    const jid = normalizeJid(rawJid);
    const phone = sanitizePhone(jidToPhone(jid));

    let contact = await prisma.contact.findFirst({
      where: {
        OR: [
          { jid },
          ...(phone ? [{ phone }] : []),
          { lid: jid },
        ],
      },
    });

    const typeChange = resolveContactTypeChange(contact, {
      contactType: body.contactType,
      leadStatus: body.leadStatus,
      leadSource: body.leadSource,
      storeName,
    });
    if (!typeChange.ok) {
      return NextResponse.json({ error: typeChange.error }, { status: 400 });
    }
    const previousType = effectiveContactType(contact);

    if (contact) {
      contact = await prisma.contact.update({
        where: { id: contact.id },
        data: {
          jid: jid.endsWith('@g.us') || jid.endsWith('@lid') ? contact.jid : jid,
          name: name !== undefined ? name : undefined,
          tags: tags !== undefined ? tags : undefined,
          notes: notes !== undefined ? notes : undefined,
          storeName: storeName !== undefined ? storeName : undefined,
          businessCategory: businessCategory !== undefined ? businessCategory : undefined,
          email: email !== undefined ? email : undefined,
          accountCreatedAt: accountCreatedAt !== undefined ? accountCreatedAt : undefined,
          address: address !== undefined ? address : undefined,
          ...typeChange.data,
        },
      });
    } else if (!jid.endsWith('@g.us') && phone) {
      // Create contact record if chat existed without a Contact row
      contact = await prisma.contact.create({
        data: {
          phone,
          jid,
          lid: jid.endsWith('@lid') ? jid : null,
          name: name || phone,
          tags: tags || null,
          notes: notes || null,
          storeName: storeName || null,
          businessCategory: businessCategory || null,
          email: email || null,
          accountCreatedAt: accountCreatedAt || null,
          address: address || null,
          isWAUser: true,
          ...typeChange.data,
        },
      });
    }

    if (contact && typeChange.data.contactType && typeChange.data.contactType !== previousType) {
      await createLog(
        'CONTACT_UPDATED',
        'SUCCESS',
        `Kontak ${contact.storeName || contact.name || contact.phone} diubah dari ${CONTACT_TYPE_LABEL[previousType]} menjadi ${CONTACT_TYPE_LABEL[typeChange.data.contactType]}`
      );
    }

    // Always link the chat to this contact so contact edits (tags, store name) show up in the Inbox
    if (contact) {
      await prisma.chat.updateMany({
        where: { id: jid, contactId: null },
        data: { contactId: contact.id },
      });
    }

    // Also update chat name if chat exists
    if (name) {
      await prisma.chat.updateMany({
        where: { id: jid },
        data: { name, ...(contact ? { contactId: contact.id } : {}) },
      });
    }

    return NextResponse.json({ ok: true, contact });
  } catch (err: any) {
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}

// DELETE contact
export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get('id');
    const jid = searchParams.get('jid');
    const deleteChats = searchParams.get('deleteChats') === 'true';

    if (!id && !jid) {
      return NextResponse.json(
        { error: 'id atau jid wajib diisi' },
        { status: 400 }
      );
    }

    const contact = await prisma.contact.findFirst({
      where: {
        OR: [
          ...(id ? [{ id }] : []),
          ...(jid ? [{ jid }] : []),
        ],
      },
    });

    if (!contact) {
      return NextResponse.json({ error: 'Kontak tidak ditemukan' }, { status: 404 });
    }

    if (deleteChats) {
      // Delete messages and chats associated with this contact
      await prisma.message.deleteMany({
        where: {
          OR: [
            { contactId: contact.id },
            { chatId: contact.jid },
            ...(contact.lid ? [{ chatId: contact.lid }] : []),
          ],
        },
      });

      await prisma.chat.deleteMany({
        where: {
          OR: [
            { contactId: contact.id },
            { id: contact.jid },
            ...(contact.lid ? [{ id: contact.lid }] : []),
          ],
        },
      });
    }

    await prisma.contact.delete({
      where: { id: contact.id },
    });

    await createLog(
      'AUTH',
      'SUCCESS',
      `Kontak "${contact.name || contact.phone}" (${contact.phone}) berhasil dihapus${
        deleteChats ? ' beserta obrolannya' : ''
      }`
    );

    return NextResponse.json({
      ok: true,
      message: 'Kontak berhasil dihapus',
      contactId: contact.id,
    });
  } catch (err: any) {
    console.error('Delete contact error:', err);
    return NextResponse.json({ error: err.message }, { status: 500 });
  }
}
