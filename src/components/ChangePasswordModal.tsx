'use client';

import React, { useEffect, useState } from 'react';
import { AlertCircle, KeyRound, Loader2, X } from 'lucide-react';
import { PASSWORD_MIN_LENGTH } from '@/lib/password-policy';

interface Props {
  open: boolean;
  onClose: () => void;
  /** Bila diisi: Admin mereset password akun lain (tanpa password lama). Bila kosong: ganti password sendiri. */
  target?: { id: string; name: string; username: string } | null;
  onSuccess?: (message: string) => void;
}

const inputClass =
  'w-full h-9 px-3 border border-[#B0C4CF] rounded-md text-[13px] focus:outline-none focus:border-[#00688E] disabled:bg-[#F4F8FA]';

export default function ChangePasswordModal({ open, onClose, target, onSuccess }: Props) {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const isAdminReset = Boolean(target);

  useEffect(() => {
    if (open) {
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      setError('');
      setSubmitting(false);
    }
  }, [open, target?.id]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError('');

    if (newPassword.length < PASSWORD_MIN_LENGTH) {
      setError(`Password baru minimal ${PASSWORD_MIN_LENGTH} karakter`);
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('Konfirmasi password tidak sama');
      return;
    }

    setSubmitting(true);
    try {
      const res = isAdminReset
        ? await fetch(`/api/admin/users/${encodeURIComponent(target!.id)}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ password: newPassword }),
          })
        : await fetch('/api/auth/change-password', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ currentPassword, newPassword }),
          });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Gagal mengganti password');

      onSuccess?.(
        isAdminReset
          ? `Password ${target!.name} berhasil direset`
          : 'Password Anda berhasil diganti'
      );
      onClose();
    } catch (err: any) {
      setError(err.message || 'Gagal mengganti password');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] flex items-center justify-center bg-black/45 p-4"
      onClick={() => !submitting && onClose()}
    >
      <div
        className="bg-white border border-[#B0C4CF] rounded-[10px] shadow-2xl max-w-[420px] w-full overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-[#D1DEE5] flex items-center justify-between">
          <h3 className="font-bold text-[14.5px] text-[#0F232E] flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-[#00688E]" />
            {isAdminReset ? 'Reset Password Anggota' : 'Ganti Password'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="p-1 text-[#5C7685] hover:text-[#0F232E] cursor-pointer disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="p-4 space-y-3.5">
            {isAdminReset && (
              <p className="text-[12.5px] text-[#435A68] leading-relaxed">
                Atur password baru untuk <strong>{target!.name}</strong>{' '}
                <span className="font-mono text-[12px]">({target!.username})</span>. Sampaikan password ini
                kepada yang bersangkutan, lalu minta ia menggantinya sendiri setelah login.
              </p>
            )}

            {error && (
              <div className="p-2.5 bg-[#FDECEC] border border-[#F7B4B6] text-[#9E1F23] text-xs rounded-md flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {!isAdminReset && (
              <div>
                <label className="block text-xs font-semibold text-[#0F232E] mb-1">Password Saat Ini</label>
                <input
                  type="password"
                  required
                  autoComplete="current-password"
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  disabled={submitting}
                  className={inputClass}
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-[#0F232E] mb-1">Password Baru</label>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder={`Minimal ${PASSWORD_MIN_LENGTH} karakter`}
                disabled={submitting}
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#0F232E] mb-1">Ulangi Password Baru</label>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={submitting}
                className={inputClass}
              />
            </div>
          </div>

          <div className="px-4 py-3 border-t border-[#D1DEE5] bg-[#F4F8FA] flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="h-8 px-3 border border-[#B0C4CF] bg-white text-xs font-semibold rounded-md cursor-pointer disabled:opacity-50"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="h-8 px-3.5 bg-[#00688E] hover:bg-[#005575] text-white text-xs font-semibold rounded-md flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-wait cursor-pointer"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              <span>{submitting ? 'Menyimpan...' : isAdminReset ? 'Reset Password' : 'Simpan Password'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
