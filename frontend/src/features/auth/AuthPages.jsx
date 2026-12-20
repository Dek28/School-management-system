import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { useAuth } from '../../context/AuthContext.jsx';
import { api } from '../../services/apiClient.js';
import { Alert, Button, Card, Field, errorText, tokenFromHash } from '../../components/ui/Card.jsx';

export function LoginPage() {
  const { status, login, notice } = useAuth();
  const navigate = useNavigate();
  const [form, setForm] = useState({ email: '', password: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (status === 'authenticated') return <Navigate to="/" replace />;

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(form.email, form.password);
      navigate('/', { replace: true });
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Sign in" subtitle="School Management System">
      <form onSubmit={submit} noValidate>
        {notice === 'AUTH_EXPIRED' && !error && (
          <Alert kind="info">
            Your session has expired. Sign in again to continue. Changes saved on this device have
            been kept and will be sent once you are signed in.
          </Alert>
        )}
        <Alert>{error}</Alert>
        <Field
          label="E-mail"
          id="email"
          type="email"
          autoComplete="username"
          required
          value={form.email}
          onChange={(e) => setForm({ ...form, email: e.target.value })}
        />
        <Field
          label="Password"
          id="password"
          type="password"
          autoComplete="current-password"
          required
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
        />
        <Button busy={busy}>Sign in</Button>
      </form>
      <p className="mt-4 text-center text-sm">
        <Link className="text-primary hover:underline" to="/forgot-password">
          Forgot your password?
        </Link>
      </p>
    </Card>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [done, setDone] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const res = await api('/auth/password/forgot', {
        method: 'POST',
        body: { email },
        auth: false,
      });
      setDone(res.data.message);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      title="Reset your password"
      subtitle="We will e-mail you a link that is valid for 1 hour."
    >
      {done ? (
        <Alert kind="ok">{done}</Alert>
      ) : (
        <form onSubmit={submit} noValidate>
          <Alert>{error}</Alert>
          <Field
            label="E-mail"
            id="email"
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <Button busy={busy}>Send reset link</Button>
        </form>
      )}
      <p className="mt-4 text-center text-sm">
        <Link className="text-primary hover:underline" to="/login">
          Back to sign in
        </Link>
      </p>
    </Card>
  );
}

export function ResetPasswordPage() {
  const [token] = useState(tokenFromHash);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/auth/password/reset', { method: 'POST', body: { token, password }, auth: false });
      setDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card title="Choose a new password" subtitle="At least 10 characters. A passphrase works well.">
      {done ? (
        <>
          <Alert kind="ok">Your password was changed. All devices were signed out.</Alert>
          <Link className="text-sm text-primary hover:underline" to="/login">
            Sign in
          </Link>
        </>
      ) : (
        <form onSubmit={submit} noValidate>
          <Alert>
            {token ? error : 'This link is incomplete. Open the link from the e-mail again.'}
          </Alert>
          <Field
            label="New password"
            id="password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
          <Button busy={busy} disabled={!token || busy}>
            Save password
          </Button>
        </form>
      )}
    </Card>
  );
}

export function AcceptInvitationPage() {
  const [token] = useState(tokenFromHash);
  const [invite, setInvite] = useState(null);
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!token) {
      setError('This link is incomplete. Open the link from the e-mail again.');
      return;
    }
    api('/auth/invitations/lookup', { method: 'POST', body: { token }, auth: false })
      .then((r) => setInvite(r.data))
      .catch((err) => setError(errorText(err)));
  }, [token]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const body = invite.passwordRequired ? { token, password } : { token };
      await api('/auth/invitations/accept', { method: 'POST', body, auth: false });
      setDone(true);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card
      title="Accept invitation"
      subtitle={
        invite ? `Join ${invite.school.name} as ${invite.email}` : 'Checking your invitation…'
      }
    >
      {done ? (
        <>
          <Alert kind="ok">Welcome! Your account is ready.</Alert>
          <Link className="text-sm text-primary hover:underline" to="/login">
            Sign in
          </Link>
        </>
      ) : (
        <form onSubmit={submit} noValidate>
          <Alert>{error}</Alert>
          {invite?.passwordRequired && (
            <Field
              label="Choose a password (at least 10 characters)"
              id="password"
              type="password"
              autoComplete="new-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
          {invite && <Button busy={busy}>Accept and continue</Button>}
        </form>
      )}
    </Card>
  );
}
