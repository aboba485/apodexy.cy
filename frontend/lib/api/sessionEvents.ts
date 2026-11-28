/**
 * The data layer tells the app when the backend no longer recognises the session
 * (a 401 on any call that needs one). SessionProvider listens and sends the user
 * to sign in again.
 */

type Listener = () => void;

const listeners = new Set<Listener>();

export function onSessionEnded(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function announceSessionEnded(): void {
  for (const listener of listeners) listener();
}
