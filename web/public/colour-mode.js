// Runs before the first paint, so a dark page does not flash white. web/app/theme.ts writes the same key.
try {
  const choice = localStorage.getItem('noodle.appearance') || 'light'
  if (choice === 'dark' || (choice === 'system' && matchMedia('(prefers-color-scheme: dark)').matches)) document.documentElement.classList.add('dark')
} catch {}
