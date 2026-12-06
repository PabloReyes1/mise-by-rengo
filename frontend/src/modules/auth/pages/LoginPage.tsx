// Entrar (Docs/03 §6, SC-74): usuario + contraseña o usuario + PIN, en cualquier equipo y sin
// código. El equipo se registra solo y la pantalla de inicio sale del rol de quien entra.
import type { LoginResponse } from '@mise/shared/contracts/auth';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { ApiError, apiFetch } from '../../../core/api/index.js';
import { homePathFor, sessionStore, useDevice } from '../../../core/session/index.js';
import { Button, cx, NumericKeypad, TextInput } from '../../../core/ui/index.js';
import { AuthLayout, FormError } from './AuthLayout.js';

type Mode = 'password' | 'pin';

const MODE_KEY = 'mise.login-mode';

function errorText(error: unknown): string | null {
  if (!error) return null;
  return error instanceof ApiError ? error.message : 'No se pudo iniciar sesión';
}

function initialMode(): Mode {
  try {
    return localStorage.getItem(MODE_KEY) === 'pin' ? 'pin' : 'password';
  } catch {
    return 'password';
  }
}

export function LoginPage() {
  const device = useDevice();
  const navigate = useNavigate();
  // Se recuerda el último modo usado en este equipo (en caja y cocina suele ser PIN)
  const [mode, setMode] = useState<Mode>(initialMode);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [pin, setPin] = useState('');

  const login = useMutation({
    mutationFn: () =>
      apiFetch<LoginResponse>(mode === 'pin' ? '/auth/pin' : '/auth/login', {
        method: 'POST',
        body:
          mode === 'pin'
            ? { username: username.trim(), pin }
            : { username: username.trim(), password },
        skipRefresh: true,
      }),
    onSuccess: (response) => {
      sessionStore.setLogin(response);
      try {
        localStorage.setItem(MODE_KEY, mode);
      } catch {
        // Sin almacenamiento solo se pierde la preferencia
      }
      void navigate(homePathFor(response.device.type), { replace: true });
    },
    onError: () => setPin(''),
  });

  const ready = username.trim().length > 0 && (mode === 'pin' ? pin.length >= 4 : password !== '');

  function choose(next: Mode) {
    setMode(next);
    setPin('');
    setPassword('');
    login.reset();
  }

  return (
    <AuthLayout title="Iniciar sesión" description={device?.name ? `En ${device.name}` : undefined}>
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) login.mutate();
        }}
      >
        <TextInput
          label="Usuario"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />

        <div
          role="radiogroup"
          aria-label="Entrar con"
          className="grid grid-cols-2 gap-1 rounded-md bg-surface p-1"
        >
          {(
            [
              ['password', 'Contraseña'],
              ['pin', 'PIN'],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={mode === value}
              onClick={() => choose(value)}
              className={cx(
                'min-h-12 rounded-md text-base font-semibold transition-colors duration-150',
                mode === value ? 'bg-primary text-white' : 'text-primary hover:bg-background',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {mode === 'password' ? (
          <TextInput
            label="Contraseña"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        ) : (
          <NumericKeypad mode="pin" maxLength={6} value={pin} onChange={setPin} label="PIN" />
        )}

        <FormError message={errorText(login.error)} />
        <Button type="submit" size="lg" fullWidth disabled={!ready} loading={login.isPending}>
          Entrar
        </Button>
      </form>
    </AuthLayout>
  );
}
