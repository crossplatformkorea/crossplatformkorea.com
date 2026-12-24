import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthActions } from '@convex-dev/auth/react';
import { useOauth, useSignInWithGithub } from '@convex-dev/auth/methods/github/react';
import { useAction, useConvexAuth, useMutation } from 'convex/react';
import { ConvexError } from 'convex/values';
import { SiGithub } from '@icons-pack/react-simple-icons';
import { ArrowLeft, ArrowRight, Mail, ShieldCheck } from 'lucide-react';
import { api } from '@convex/_generated/api';
import { ErrorCode } from '@convex/constants';
import { t, getLocale } from '../../../lib/i18n';
import { cn, devConsole } from '../../../lib/utils';
import { userFacingErrorMessage } from '../../../lib/errors';
import { createSignInHref } from '../../../lib/authRedirect';
import { Button } from '../../uis/Button';

// Upper bound on waiting for the Convex client to pick up the new identity.
const PROFILE_SYNC_TIMEOUT_MS = 5000;

// Re-submitting the email within this window returns to the code screen without
// requesting a new code — each new request invalidates the previous email's code.
const RESEND_COOLDOWN_MS = 30_000;

interface SigningInProps {
  returnTo: string;
}

export default function SigningIn({ returnTo }: SigningInProps) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [isCodeSent, setIsCodeSent] = useState(false);
  // GitHub is the headline path; the email form is revealed on request. Email
  // sign-in stays fully supported — this only changes which one leads.
  const [showEmailForm, setShowEmailForm] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [pendingProfileEmail, setPendingProfileEmail] = useState<string | null>(null);
  const [isGitHubLoading, setIsGitHubLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const { setSession } = useAuthActions();
  const { signIn: signInWithGithub } = useSignInWithGithub(api.auth);
  const { flowError } = useOauth();
  const sendEmailCode = useAction(api.emailCodes.sendEmailCode);
  const signInWithEmailCode = useMutation(api.emailCodes.signInWithEmailCode);
  const { isAuthenticated } = useConvexAuth();
  const navigate = useNavigate();
  const createOrUpdateUser = useMutation(api.users.mutation.createOrUpdateUser);
  const lastCodeSentRef = useRef<{ email: string; at: number } | null>(null);

  const handleSendCode = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsLoading(true);
    setError(null);

    // The previously emailed code is still valid; requesting another would
    // silently invalidate it, so just return to the code screen.
    const lastSent = lastCodeSentRef.current;
    if (lastSent && lastSent.email === email && Date.now() - lastSent.at < RESEND_COOLDOWN_MS) {
      setIsCodeSent(true);
      setIsLoading(false);
      return;
    }

    try {
      await sendEmailCode({ email, locale: getLocale() });
      lastCodeSentRef.current = { email, at: Date.now() };
      setIsCodeSent(true);
    } catch (sendError) {
      devConsole.error('Error sending verification code:', sendError);
      setError(userFacingErrorMessage(sendError, t('signIn.errors.sendCodeFailed')));
      // The last code that was sent still works, so let the member enter it.
      if (sendError instanceof ConvexError && sendError.data === ErrorCode.TOO_MANY_ATTEMPTS) {
        setIsCodeSent(true);
      }
    } finally {
      setIsLoading(false);
    }
  };

  const handleGitHubSignIn = async () => {
    setIsGitHubLoading(true);
    setError(null);

    // GitHub sends the member back to this page, which finishes the sign-in and
    // goes on to `returnTo`, or shows what went wrong.
    const redirectTo = new URL(createSignInHref(returnTo), window.location.origin).href;
    const result = await signInWithGithub({ redirectTo });
    if (result.status === 'error') {
      const { cause } = result.userError;
      devConsole.error('Error signing in with GitHub:', cause);
      setError(userFacingErrorMessage(cause, t('signIn.errors.githubFailed')));
      setIsGitHubLoading(false);
    }
  };

  const handleVerifyCode = async (event: React.FormEvent) => {
    event.preventDefault();
    setIsLoading(true);
    setError(null);

    try {
      const result = await signInWithEmailCode({ email, code });
      if (result.status === 'error') {
        setError(
          t(
            result.error === 'TOO_MANY_ATTEMPTS'
              ? 'errors.auth.tooManyAttempts'
              : 'signIn.errors.invalidCode',
          ),
        );
        setIsLoading(false);
        return;
      }
      await setSession(result.tokens);
      // `setSession` resolves once the tokens are stored, but the Convex client has
      // not re-authenticated its socket yet. Calling the profile mutation here
      // sends it unauthenticated, so defer it until `isAuthenticated` flips.
      setPendingProfileEmail(email);
    } catch (verifyError) {
      devConsole.error('Error verifying code:', verifyError);
      setError(userFacingErrorMessage(verifyError, t('errors.general')));
      setIsLoading(false);
    }
  };

  useEffect(() => {
    if (!pendingProfileEmail) return;

    let cancelled = false;

    const goToDestination = () => {
      if (cancelled) return;
      setPendingProfileEmail(null);
      setIsLoading(false);
      void navigate(returnTo, { replace: true });
    };

    // The sign-in already succeeded, so never strand the user on the form if the
    // client identity is slow to settle. Use a full reload rather than an SPA
    // navigate: while the socket re-auth is pending, useConvexAuth reports
    // isLoading:false + isAuthenticated:false, so route guards would bounce an
    // apparently signed-out user straight back to this form. A fresh load
    // re-reads the stored token with isLoading:true and the guards wait.
    const timeout = setTimeout(() => {
      if (cancelled) return;
      window.location.replace(returnTo);
    }, PROFILE_SYNC_TIMEOUT_MS);

    const cleanup = () => {
      cancelled = true;
      clearTimeout(timeout);
    };

    if (!isAuthenticated) return cleanup;

    const finishSignIn = async () => {
      try {
        await createOrUpdateUser({ email: pendingProfileEmail });
      } catch (profileError) {
        // The profile page recreates a missing profile on its own, so a failure
        // here must not surface as a sign-in error.
        devConsole.error('Failed to create user profile after sign-in:', profileError);
      }

      clearTimeout(timeout);
      goToDestination();
    };

    void finishSignIn();

    return cleanup;
  }, [pendingProfileEmail, isAuthenticated, createOrUpdateUser, navigate, returnTo]);

  // Leaving GitHub's page without signing in is not a failure worth a message.
  const githubError =
    !showEmailForm && !isGitHubLoading && flowError && flowError.error !== 'ACCESS_DENIED';
  const shownError = error ?? (githubError ? t('signIn.errors.githubFailed') : null);
  const errorMessage = shownError ? (
    <div
      role="alert"
      className="rounded-xl border border-destructive/25 bg-destructive/10 px-4 py-3 text-sm text-destructive"
    >
      {shownError}
    </div>
  ) : null;

  if (isCodeSent) {
    return (
      <>
        <div className="mb-8">
          <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-xl border border-primary/25 bg-primary/10 text-primary">
            <ShieldCheck size={21} />
          </div>
          <h2 className="text-3xl font-bold tracking-[-0.045em] sm:text-4xl">
            {t('signIn.verifyEmailTitle')}
          </h2>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">
            <span className="break-all font-medium text-foreground">{email}</span>
            <br />
            {t('signIn.verifyEmailMessage')}
            <br />
            {t('signIn.codeReplaceNotice')}
          </p>
        </div>

        <form className="space-y-5" onSubmit={(event) => void handleVerifyCode(event)}>
          <div>
            <label htmlFor="code" className="field-label">
              {t('signIn.verificationCodeLabel')}
            </label>
            <input
              id="code"
              name="code"
              type="text"
              value={code}
              onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 8))}
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{8}"
              maxLength={8}
              required
              autoFocus
              className="field-control h-16 text-center font-mono text-2xl tracking-[0.32em] sm:text-3xl"
              placeholder="00000000"
            />
          </div>

          {errorMessage}

          <Button
            type="submit"
            disabled={isLoading || code.length !== 8}
            variant="auth"
            size="lg"
            className="w-full"
          >
            {isLoading ? t('signIn.verifying') : t('signIn.verifyCode')}
            {!isLoading && <ArrowRight size={17} />}
          </Button>
          <Button
            type="button"
            onClick={() => {
              setError(null);
              setIsCodeSent(false);
            }}
            variant="ghost"
            size="lg"
            className="w-full"
          >
            <ArrowLeft size={16} />
            {t('signIn.back')}
          </Button>
        </form>
      </>
    );
  }

  if (showEmailForm) {
    return (
      <>
        <div className="mb-8">
          <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-xl border border-primary/25 bg-primary/10 text-primary">
            <Mail size={20} />
          </div>
          <h2 className="text-3xl font-bold tracking-[-0.045em] sm:text-4xl">
            {t('signIn.title')}
          </h2>
          <p className="mt-3 text-sm leading-6 text-muted-foreground">{t('signIn.signInMessage')}</p>
        </div>

        <form className="space-y-5" onSubmit={(event) => void handleSendCode(event)}>
          <div>
            <label htmlFor="email" className="field-label">
              {t('signIn.emailLabel')}
            </label>
            <input
              id="email"
              name="email"
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              spellCheck={false}
              autoCapitalize="none"
              required
              autoFocus
              className="field-control h-12"
              placeholder={t('signIn.emailPlaceholder')}
            />
          </div>

          {errorMessage}

          <Button type="submit" disabled={isLoading} variant="auth" size="lg" className="w-full">
            {isLoading ? t('signIn.sendingCode') : t('signIn.signInWithEmail')}
            {!isLoading && <ArrowRight size={17} />}
          </Button>
          <Button
            type="button"
            onClick={() => {
              setError(null);
              setShowEmailForm(false);
            }}
            variant="ghost"
            size="lg"
            className="w-full"
          >
            <ArrowLeft size={16} />
            {t('signIn.back')}
          </Button>
        </form>
      </>
    );
  }

  return (
    <>
      <div className="mb-8">
        <div className="mb-5 flex h-11 w-11 items-center justify-center rounded-xl border border-primary/25 bg-primary/10 text-primary">
          <SiGithub size={20} aria-hidden="true" />
        </div>
        <h2 className="text-3xl font-bold tracking-[-0.045em] sm:text-4xl">{t('signIn.title')}</h2>
        <p className="mt-3 text-sm leading-6 text-muted-foreground">
          {t('signIn.chooseMethodMessage')}
        </p>
      </div>

      <Button
        type="button"
        onClick={() => void handleGitHubSignIn()}
        disabled={isGitHubLoading}
        variant="auth"
        size="lg"
        className="w-full"
      >
        <SiGithub size={18} aria-hidden="true" />
        {isGitHubLoading ? t('signIn.signingInWithGithub') : t('signIn.continueWithGithub')}
      </Button>

      <p className="mt-3 text-center text-xs leading-5 text-muted-foreground">
        {t('signIn.githubRedirectNotice', { app: t('common.appName') })}
      </p>

      {errorMessage ? <div className="mt-5">{errorMessage}</div> : null}

      <div className="my-7 flex items-center gap-4 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        <span>{t('signIn.or')}</span>
        <span className="h-px flex-1 bg-border" />
      </div>

      <button
        type="button"
        onClick={() => {
          setError(null);
          setShowEmailForm(true);
        }}
        className={cn(
          'group flex w-full items-center justify-center gap-1.5 rounded-md px-3 py-2',
          'text-sm font-medium text-muted-foreground transition-colors hover:text-foreground',
        )}
      >
        {t('signIn.useEmailInstead')}
        <ArrowRight size={15} className="transition-transform group-hover:translate-x-0.5" />
      </button>
    </>
  );
}
