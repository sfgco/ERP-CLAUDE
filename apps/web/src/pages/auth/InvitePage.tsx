import { useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Camera, CheckCircle2 } from 'lucide-react';
import {
  INVITATION_PHOTO_MAX_BYTES,
  INVITATION_PHOTO_MIME_TYPES,
  type OpenedInvitation,
} from '@eayni/shared';
import { ApiError, post } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/errors';
import { AuthLayout } from '@/shared/layout/AuthLayout';
import { Alert, Button, Field, Input, Spinner, cx } from '@/shared/ui';

/**
 * «تفعيل حسابك» — the invitation link's page [EP §3; EP §5–8; DECISIONS §49]. Public (no session): the link's token is
 * its only key and travels in the request body. Steps: welcome with the name and the department → the password (the
 * server applies the existing rules) → the photo and the fields the employee may edit → the privacy notice → done
 * (signed in). Phone-first, right to left, the login page's look.
 */
type Step = 0 | 1 | 2 | 3 | 4;
const ADDRESS_FIELDS = ['buildingNo', 'street', 'district', 'city', 'postalCode'] as const;
type AddressField = (typeof ADDRESS_FIELDS)[number];

export function InvitePage() {
  const { token = '' } = useParams();
  const { t } = useTranslation();
  const nav = useNavigate();
  const { refresh } = useAuth();
  const [step, setStep] = useState<Step>(0);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [passwordError, setPasswordError] = useState<string>();
  const [photo, setPhoto] = useState<{ attachmentId: string; preview: string }>();
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState<string>();
  const [mobile, setMobile] = useState('');
  const [extension, setExtension] = useState('');
  const [address, setAddress] = useState<Record<AddressField, string>>({
    buildingNo: '',
    street: '',
    district: '',
    city: '',
    postalCode: '',
  });
  const [mobileError, setMobileError] = useState<string>();
  const [accepted, setAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  const [done, setDone] = useState<{ email: string; mfa: string }>();
  const fileRef = useRef<HTMLInputElement>(null);

  // The token is in this page's address: no request from it may carry that address as `Referer` (DECISIONS §49 — no
  // log holds the token). `strict-origin`, not `no-referrer`: the browser still sends this page's `Origin` on the POSTs,
  // which the CSRF guard needs (under `no-referrer` it would send `Origin: null` and be refused — §48). Set before the
  // first request (a layout effect runs before the query's own effects).
  useLayoutEffect(() => {
    const meta = document.createElement('meta');
    meta.name = 'referrer';
    meta.content = 'strict-origin';
    document.head.appendChild(meta);
    return () => meta.remove();
  }, []);

  // Opening the link records «مفتوحة» on the server (first valid open); it is asked once, never retried.
  const opened = useQuery({
    queryKey: ['invitation', token],
    queryFn: () => post<OpenedInvitation>('/auth/invitations/open', { token }),
    retry: false,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  if (opened.isLoading)
    return (
      <AuthLayout title={t('invite.title')}>
        <Spinner label={t('invite.loading')} />
      </AuthLayout>
    );
  if (invalid || (opened.isError && !done))
    return (
      <AuthLayout title={t('invite.invalidTitle')}>
        <div className="space-y-4">
          <Alert kind="error">{opened.isError ? errorMessage(opened.error) : t('invite.invalidHint')}</Alert>
          <Link to="/login" className="block">
            <Button className="w-full">{t('invite.toLogin')}</Button>
          </Link>
        </div>
      </AuthLayout>
    );
  const info = opened.data!;

  const checkPassword = () => {
    if (password.length < info.passwordMinLength)
      return t('invite.passwordShort', { min: info.passwordMinLength });
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return t('invite.passwordMix');
    if (password !== confirm) return t('auth.passwordMismatch');
    return undefined;
  };

  const uploadPhoto = async (file?: File) => {
    if (!file) return;
    setPhotoError(undefined);
    if (
      !(INVITATION_PHOTO_MIME_TYPES as readonly string[]).includes(file.type) ||
      file.size > INVITATION_PHOTO_MAX_BYTES
    ) {
      setPhotoError(t('invite.photoTypes'));
      return;
    }
    setPhotoBusy(true);
    try {
      const pre = await post<{
        attachmentId: string;
        upload: { url: string; method: string; headers: Record<string, string> };
      }>('/auth/invitations/photo', { token, fileName: file.name, mimeType: file.type, size: file.size });
      // The presigned URL carries its own authorization; no cookie goes to the storage.
      const put = await fetch(pre.upload.url, {
        method: pre.upload.method,
        headers: pre.upload.headers,
        body: file,
        credentials: 'omit',
      });
      if (!put.ok) throw new Error(t('invite.photoFailed'));
      setPhoto({ attachmentId: pre.attachmentId, preview: URL.createObjectURL(file) });
    } catch (e) {
      if (e instanceof ApiError && e.code === 'invitation_invalid') setInvalid(true);
      setPhotoError(e instanceof ApiError ? errorMessage(e) : t('invite.photoFailed'));
    } finally {
      setPhotoBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const activate = async () => {
    setSubmitting(true);
    setSubmitError(undefined);
    const addr = Object.fromEntries(
      Object.entries(address)
        .filter(([, v]) => v.trim())
        .map(([k, v]) => [k, v.trim()]),
    );
    const contact = {
      ...(mobile.trim() ? { mobile: mobile.replace(/\s+/g, '') } : {}),
      ...(extension.trim() ? { extension: extension.trim() } : {}),
      ...(Object.keys(addr).length ? { address: addr } : {}),
    };
    try {
      const r = await post<{ ok: boolean; mfa: string; email: string }>('/auth/invitations/activate', {
        token,
        password,
        confirmPassword: confirm,
        ...(photo ? { photoAttachmentId: photo.attachmentId } : {}),
        ...(Object.keys(contact).length ? { contact } : {}),
        privacyAccepted: true,
        privacyVersion: info.privacyVersion,
      });
      setPassword('');
      setConfirm('');
      setDone({ email: r.email, mfa: r.mfa });
      setStep(4);
      await refresh();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'invitation_invalid') setInvalid(true);
      else if (e instanceof ApiError && e.status === 400) {
        const paths = ((e.details as { path?: string }[] | undefined) ?? []).map((d) => d.path ?? '');
        if (paths.some((p) => p.startsWith('contact'))) {
          setSubmitError(errorMessage(e));
          setStep(2);
        } else if (paths.some((p) => p === 'password' || p === 'confirmPassword') || !paths.length) {
          // The password rules are the server's: its message goes back to the password step.
          setPasswordError(errorMessage(e));
          setStep(1);
        } else setSubmitError(errorMessage(e));
      } else setSubmitError(errorMessage(e));
    } finally {
      setSubmitting(false);
    }
  };

  const steps = [
    t('invite.steps.welcome'),
    t('invite.steps.password'),
    t('invite.steps.profile'),
    t('invite.steps.privacy'),
  ];
  return (
    <AuthLayout title={step === 4 ? t('invite.doneTitle') : t('invite.title')}>
      {step < 4 && (
        <div className="mb-5">
          <div className="mb-2 flex gap-1.5" aria-hidden>
            {steps.map((s, i) => (
              <span
                key={s}
                className={cx('h-1.5 flex-1 rounded-full', i <= step ? 'bg-brand-600' : 'bg-slate-200')}
              />
            ))}
          </div>
          <p className="text-xs text-slate-500">
            {t('invite.stepOf', { n: step + 1, total: steps.length, name: steps[step] })}
          </p>
        </div>
      )}

      {step === 0 && (
        <div className="space-y-4">
          <div>
            <p className="text-lg font-semibold text-slate-900">
              {t('invite.welcome', { name: info.fullNameAr })}
            </p>
            {info.departmentNameAr && (
              <p className="mt-1 text-sm text-slate-600">{`${t('invite.department')}: ${info.departmentNameAr}`}</p>
            )}
          </div>
          <p className="text-sm text-slate-700">{t('invite.welcomeHint')}</p>
          <Alert kind="info">{t('invite.notYou')}</Alert>
          <Button className="w-full" onClick={() => setStep(1)}>
            {t('invite.start')}
          </Button>
        </div>
      )}

      {step === 1 && (
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const err = checkPassword();
            setPasswordError(err);
            if (!err) setStep(2);
          }}
        >
          {passwordError && <Alert kind="error">{passwordError}</Alert>}
          <Field
            label={t('auth.newPassword')}
            hint={t('invite.passwordHint', { min: info.passwordMinLength })}
            required
          >
            <Input
              type="password"
              autoComplete="new-password"
              dir="ltr"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </Field>
          <Field label={t('auth.confirmPassword')} required>
            <Input
              type="password"
              autoComplete="new-password"
              dir="ltr"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </Field>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" className="flex-1" onClick={() => setStep(0)}>
              {t('invite.back')}
            </Button>
            <Button type="submit" className="flex-1">
              {t('invite.next')}
            </Button>
          </div>
        </form>
      )}

      {step === 2 && (
        <form
          className="space-y-4"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            const bad = mobile.trim() && !/^\+?\d{9,15}$/.test(mobile.replace(/\s+/g, ''));
            setMobileError(bad ? t('invite.mobileInvalid') : undefined);
            if (!bad) setStep(3);
          }}
        >
          {submitError && <Alert kind="error">{submitError}</Alert>}
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-slate-800">{t('invite.photo')}</h2>
            <div className="flex items-center gap-3">
              <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-full border border-slate-200 bg-slate-50">
                {photo ? (
                  <img src={photo.preview} alt={t('invite.photo')} className="size-full object-cover" />
                ) : (
                  <Camera className="size-7 text-slate-400" aria-hidden />
                )}
              </div>
              <div className="min-w-0 flex-1 space-y-1">
                <input
                  ref={fileRef}
                  type="file"
                  className="hidden"
                  accept={INVITATION_PHOTO_MIME_TYPES.join(',')}
                  onChange={(e) => uploadPhoto(e.target.files?.[0])}
                />
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  loading={photoBusy}
                  onClick={() => fileRef.current?.click()}
                >
                  {photo ? t('invite.photoChange') : t('invite.photoPick')}
                </Button>
                <p className="text-xs text-slate-500">{t('invite.photoHint')}</p>
              </div>
            </div>
            {photoError && <Alert kind="error">{photoError}</Alert>}
          </section>
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-800">{t('invite.contactTitle')}</h2>
            <Field label={t('hr.mobile')} error={mobileError}>
              <Input
                dir="ltr"
                inputMode="tel"
                autoComplete="tel"
                placeholder="+9665xxxxxxxx"
                value={mobile}
                onChange={(e) => setMobile(e.target.value)}
              />
            </Field>
            <Field label={t('hr.extension')}>
              <Input
                dir="ltr"
                inputMode="numeric"
                value={extension}
                onChange={(e) => setExtension(e.target.value)}
              />
            </Field>
          </section>
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-slate-800">{t('hr.address')}</h2>
            {ADDRESS_FIELDS.map((f) => (
              <Field key={f} label={t(`hr.addressFields.${f}`)}>
                <Input
                  value={address[f]}
                  inputMode={f === 'buildingNo' || f === 'postalCode' ? 'numeric' : undefined}
                  dir={f === 'buildingNo' || f === 'postalCode' ? 'ltr' : undefined}
                  onChange={(e) => setAddress({ ...address, [f]: e.target.value })}
                />
              </Field>
            ))}
          </section>
          <Alert kind="info">{t('invite.sensitiveNote')}</Alert>
          <div className="flex gap-2">
            <Button type="button" variant="secondary" className="flex-1" onClick={() => setStep(1)}>
              {t('invite.back')}
            </Button>
            <Button type="submit" className="flex-1" disabled={photoBusy}>
              {t('invite.next')}
            </Button>
          </div>
        </form>
      )}

      {step === 3 && (
        <div className="space-y-4">
          <h2 className="text-sm font-semibold text-slate-800">{t('invite.privacyTitle')}</h2>
          <div className="max-h-64 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-3 text-sm leading-7 text-slate-700">
            {t('invite.privacyBody')}
          </div>
          <label className="flex min-h-11 items-start gap-3 text-sm">
            <input
              type="checkbox"
              className="mt-0.5 size-5 shrink-0"
              checked={accepted}
              onChange={(e) => setAccepted(e.target.checked)}
            />
            <span>{t('invite.privacyAccept')}</span>
          </label>
          {submitError && <Alert kind="error">{submitError}</Alert>}
          <div className="flex gap-2">
            <Button type="button" variant="secondary" className="flex-1" onClick={() => setStep(2)}>
              {t('invite.back')}
            </Button>
            <Button className="flex-1" disabled={!accepted} loading={submitting} onClick={activate}>
              {t('invite.activate')}
            </Button>
          </div>
        </div>
      )}

      {step === 4 && done && (
        <div className="space-y-4 text-center">
          <CheckCircle2 className="mx-auto size-12 text-emerald-600" aria-hidden />
          <p className="text-sm text-slate-700">{t('invite.doneHint')}</p>
          <p dir="ltr" className="break-all rounded-lg bg-slate-100 px-3 py-2 font-medium">
            {done.email}
          </p>
          <Button
            className="w-full"
            onClick={() => nav(done.mfa === 'none' ? '/' : '/mfa', { replace: true })}
          >
            {t('invite.enter')}
          </Button>
        </div>
      )}
    </AuthLayout>
  );
}
