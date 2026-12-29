const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
const enabled = !isLocal || new URLSearchParams(location.search).has('sw');

if ('serviceWorker' in navigator && enabled) {
  start().catch((error) => console.warn('Service worker setup failed', error));
}

async function start() {
  const sw = navigator.serviceWorker;
  let controlled = Boolean(sw.controller);
  let reloading = false;

  sw.addEventListener('controllerchange', () => {
    if (!controlled) {
      controlled = true; // First install: do not reload.
      return;
    }
    if (reloading) return;
    reloading = true;
    location.reload();
  });

  const reg = await sw.register(new URL('./sw.js', import.meta.url), {
    updateViaCache: 'none',
  });

  const watch = (worker) => {
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && sw.controller) offerUpdate(reg);
    });
  };

  if (reg.waiting && sw.controller) offerUpdate(reg);
  watch(reg.installing);
  reg.addEventListener('updatefound', () => watch(reg.installing));

  const check = () => reg.update().catch(() => {}); // Offline is fine.
  check();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') check();
  });
  setInterval(check, 60 * 60 * 1000);
}

function offerUpdate(reg) {
  if (document.getElementById('pwa-update')) return;
  const button = document.createElement('button');
  button.id = 'pwa-update';
  button.type = 'button';
  button.textContent = 'Update available';
  button.addEventListener('click', () => {
    button.disabled = true;
    reg.waiting?.postMessage('SKIP_WAITING');
  });
  document.body.append(button);
}
