// Entrar (Docs/03 §6, SC-74): usuario + contraseña o usuario + PIN, en cualquier equipo y sin
// código. El equipo se registra solo y la pantalla de inicio sale del rol de quien entra.
// Sin conexión (Docs/09 §7, SC-75): en una caja o equipo de administración que ya tiene los PIN
// guardados, se entra con usuario + PIN validado en el equipo; la sesión se completa al volver.
// Rediseño 2026-12-06 (Docs/18 §6c): tarjeta compacta en tablet, logo del restaurante, teclado
// de PIN con teclas de 64 px y errores con ícono y texto.
import type { LoginResponse } from '@mise/shared/contracts/auth';
import { useMutation } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { WifiOff } from 'lucide-react';
import { useNavigate } from 'react-router';
import { ApiError, apiFetch } from '../../../core/api/index.js';
import {
  canEnterOffline,
  useConnectivity,
  verifyOfflineLogin,
} from '../../../core/offline/index.js';
import { homePathFor, sessionStore, useDevice } from '../../../core/session/index.js';
import { Button, cx, NumericKeypad, TextInput } from '../../../core/ui/index.js';
import { AuthLayout, FormError } from './AuthLayout.js';

type Mode = 'password' | 'pin';

const MODE_KEY = 'mise.login-mode';

function errorText(error: unknown): string | null {
  if (!error) return null;
  if (error instanceof ApiError) return error.message;
  return error instanceof Error && error.message
    ? error.message
    : 'Revisa la conexión e intenta de nuevo.';
}

/** Lo que devuelve entrar: en línea, la respuesta del servidor; sin conexión, solo el área */
type Entered = { online: LoginResponse } | { offline: true };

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
  const connectivity = useConnectivity();
  const offline = connectivity === 'offline';
  const [offlineReady, setOfflineReady] = useState(false);
  useEffect(() => {
    void canEnterOffline().then(setOfflineReady);
  }, [device?.deviceId]);
  // Sin conexión solo se puede entrar con PIN (la contraseña la valida el servidor)
  const effectiveMode: Mode = offline && offlineReady ? 'pin' : mode;

  const login = useMutation({
    // Sin conexión también se intenta (se valida en el equipo, SC-75)
    networkMode: 'always',
    mutationFn: async (): Promise<Entered> => {
      if (offline && offlineReady && device) {
        const user = await verifyOfflineLogin(username, pin);
        sessionStore.enterOffline(user, pin);
        return { offline: true };
      }
      const response = await apiFetch<LoginResponse>(
        effectiveMode === 'pin' ? '/auth/pin' : '/auth/login',
        {
          method: 'POST',
          body:
            effectiveMode === 'pin'
              ? { username: username.trim(), pin }
              : { username: username.trim(), password },
          skipRefresh: true,
        },
      );
      return { online: response };
    },
    onSuccess: (entered) => {
      if ('online' in entered) sessionStore.setLogin(entered.online);
      try {
        localStorage.setItem(MODE_KEY, effectiveMode);
      } catch {
        // Sin almacenamiento solo se pierde la preferencia
      }
      const type = 'online' in entered ? entered.online.device.type : device!.type;
      void navigate(homePathFor(type), { replace: true });
    },
    onError: () => setPin(''),
  });

  const ready =
    username.trim().length > 0 && (effectiveMode === 'pin' ? pin.length >= 4 : password !== '');

  function choose(next: Mode) {
    setMode(next);
    setPin('');
    setPassword('');
    login.reset();
  }

  return (
    <AuthLayout title="Iniciar sesión" description={device?.name ? `En ${device.name}` : undefined}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) login.mutate();
        }}
      >
        {offline && (
          <p
            role="status"
            className="flex items-start gap-2 rounded-md border border-secondary bg-surface px-4 py-3 text-base text-primary"
          >
            <WifiOff aria-hidden className="mt-0.5 size-5 shrink-0" />
            <span>
              <strong className="font-bold">Sin conexión.</strong>{' '}
              {offlineReady
                ? 'Entra con tu usuario y PIN; este equipo lo valida y se confirma al volver el internet.'
                : 'Este equipo no tiene los PIN guardados: espera a que vuelva el internet o entra en la caja.'}
            </span>
          </p>
        )}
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
              aria-checked={effectiveMode === value}
              onClick={() => choose(value)}
              disabled={offline && offlineReady && value === 'password'}
              className={cx(
                'min-h-12 rounded-md text-base font-semibold transition-colors duration-150',
                effectiveMode === value
                  ? 'bg-primary text-white'
                  : 'text-primary hover:bg-background',
              )}
            >
              {label}
            </button>
          ))}
        </div>

        {effectiveMode === 'password' ? (
          <TextInput
            label="Contraseña"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        ) : (
          <div className="mx-auto w-full max-w-xs">
            <NumericKeypad mode="pin" maxLength={6} value={pin} onChange={setPin} label="PIN" />
          </div>
        )}

        <FormError message={errorText(login.error)} />
        <Button type="submit" size="lg" fullWidth disabled={!ready} loading={login.isPending}>
          Entrar
        </Button>
      </form>
    </AuthLayout>
  );
}
