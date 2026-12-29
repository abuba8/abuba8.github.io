// ---- Theme toggle ----
document.getElementById('theme-toggle').addEventListener('click', () => {
  const current = document.documentElement.getAttribute('data-theme');
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('theme', next);
});


// ---- Project demo: load the game only when asked ----
const demoPlay = document.getElementById('demo-play');
if (demoPlay) {
  demoPlay.addEventListener('click', () => {
    const frame = document.getElementById('demo-frame');
    const game = document.createElement('iframe');
    game.src = frame.dataset.src;
    game.title = 'Driving game';
    game.allow = 'fullscreen';
    game.addEventListener('load', () => game.contentWindow.focus()); // keys go to the game
    frame.replaceChildren(game);
  });
}

// ---- Local development: open the real demo if its server is running ----
if (['localhost', '127.0.0.1'].includes(location.hostname)) {
  document.querySelectorAll('[data-local-demo]').forEach((link) => {
    link.addEventListener('click', async (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      const page = link.href;
      const demo = link.dataset.localDemo;
      try {
        await fetch(demo, { mode: 'no-cors', signal: AbortSignal.timeout(1500) });
        location.href = demo;
      } catch {
        location.href = page; // not running: the hosted demo page
      }
    });
  });
}
