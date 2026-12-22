(() => {
  const trigger = document.getElementById('menuTrigger');
  const popup = document.getElementById('menuPopup');
  const backdrop = document.getElementById('menuBackdrop');

  function setOpen(open) {
    trigger.setAttribute('aria-expanded', String(open));
    popup.classList.toggle('active', open);
    backdrop.classList.toggle('active', open);
  }

  trigger.addEventListener('click', () => setOpen(!popup.classList.contains('active')));
  document.addEventListener('click', event => {
    if (!trigger.contains(event.target)) setOpen(false);
  });
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape' && popup.classList.contains('active')) {
      setOpen(false);
      trigger.focus();
    }
  });
  document.addEventListener('focusin', event => {
    if (!trigger.contains(event.target) && !popup.contains(event.target)) setOpen(false);
  });
})();
