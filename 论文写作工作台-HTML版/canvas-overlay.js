(() => {
  'use strict';
  const trigger = document.querySelector('.topbar-workflow');
  const workspace = document.getElementById('workspace');
  if (!trigger || !workspace) return;
  const entryPoint = trigger.parentElement;
  const title = trigger.textContent;
  const tools = workspace.querySelector('.topbar-micro-tools');
  const icon = document.querySelector('#nav-workflow .line-icon')?.cloneNode();
  function placeTrigger() {
    const inWorkspace = !workspace.hidden && Boolean(tools && icon);
    (inWorkspace ? tools : entryPoint).append(trigger);
    trigger.classList.toggle('topbar-icon-btn', inWorkspace);
    trigger.classList.toggle('button', !inWorkspace);
    trigger.setAttribute('aria-label', title);
    trigger.title = title;
    trigger.replaceChildren(inWorkspace ? icon : title);
  }
  placeTrigger();
  new MutationObserver(placeTrigger).observe(workspace, { attributes: true, attributeFilter: ['hidden'] });
  trigger.addEventListener('click', event => {
    if (!window.workbenchOpenWorkflow || workspace.hidden) return;
    event.preventDefault();
    window.workbenchOpenWorkflow();
  });
})();
