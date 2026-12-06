// Ruta inicial: sin sesión → entrar; con sesión → el área de su rol (SC-74).
import { Navigate } from 'react-router';
import { homePathFor, useDevice, useSession } from '../core/session/index.js';

export function StartRedirect() {
  const device = useDevice();
  const session = useSession();
  if (!device || !session) return <Navigate to="/entrar" replace />;
  return <Navigate to={homePathFor(device.type)} replace />;
}
