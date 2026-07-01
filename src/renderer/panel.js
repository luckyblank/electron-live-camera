const api = window.cameraOverlay;

const state = {
  settings: null,
  devices: []
};

const elements = {
  root: document.querySelector('#panelRoot'),
  card: document.querySelector('#panelCard'),
  statusText: document.querySelector('#statusText'),
  topButton: document.querySelector('#topButton'),
  privacyButton: document.querySelector('#privacyButton'),
  clickThroughButton: document.querySelector('#clickThroughButton'),
  shortcutButton: document.querySelector('#shortcutButton'),
  closeButton: document.querySelector('#closeButton'),
  mirrorButton: document.querySelector('#mirrorButton'),
  opacityRange: document.querySelector('#opacityRange'),
  filterSelect: document.querySelector('#filterSelect'),
  cameraSelect: document.querySelector('#cameraSelect'),
  shapeButtons: [...document.querySelectorAll('[data-shape-option]')],
  ratioButtons: [...document.querySelectorAll('[data-ratio-option]')],
  positionButtons: [...document.querySelectorAll('[data-position]')],
  shortcutSection: document.querySelector('#shortcutSection'),
  shortcutList: document.querySelector('#shortcutList')
};

function mergeDeep(base, patch) {
  const out = { ...base };

  for (const [key, value] of Object.entries(patch)) {
    const isObject = value && typeof value === 'object' && !Array.isArray(value);
    out[key] = isObject && out[key] && typeof out[key] === 'object' ? mergeDeep(out[key], value) : value;
  }

  return out;
}

function reportSize() {
  requestAnimationFrame(() => {
    api.resizePanel({ width: 240, height: elements.card.offsetHeight + 18 });
  });
}

function applyControls() {
  const { appearance, window: windowSettings } = state.settings;
  const isCircle = appearance.shape === 'circle';

  elements.root.dataset.private = String(appearance.privacy);
  elements.topButton.classList.toggle('is-active', windowSettings.alwaysOnTop);
  elements.clickThroughButton.classList.toggle('is-active', windowSettings.clickThrough);
  elements.mirrorButton.classList.toggle('is-active', appearance.mirror);
  elements.opacityRange.value = String(Math.round(appearance.opacity * 100));
  elements.filterSelect.value = appearance.filter;
  elements.privacyButton.title = appearance.privacy ? '恢复画面' : '遮挡画面';

  for (const button of elements.shapeButtons) {
    button.classList.toggle('is-active', button.dataset.shapeOption === appearance.shape);
  }

  for (const button of elements.ratioButtons) {
    button.classList.toggle('is-active', button.dataset.ratioOption === appearance.ratio);
    button.disabled = isCircle;
  }

  for (const button of elements.positionButtons) {
    button.classList.toggle('is-active', button.dataset.position === windowSettings.position);
  }
}

function renderDevices() {
  const selectedDeviceId = state.settings?.camera?.deviceId || '';
  elements.cameraSelect.replaceChildren();

  const defaultOption = document.createElement('option');
  defaultOption.value = '';
  defaultOption.textContent = '默认摄像头';
  defaultOption.selected = selectedDeviceId === '';
  elements.cameraSelect.append(defaultOption);

  state.devices.forEach((device) => {
    const option = document.createElement('option');
    option.value = device.deviceId;
    option.textContent = device.label;
    option.selected = device.deviceId === selectedDeviceId;
    elements.cameraSelect.append(option);
  });

  elements.cameraSelect.disabled = state.devices.length === 0;
}

function applyLocal(partial) {
  state.settings = mergeDeep(state.settings, partial);
  applyControls();
}

async function update(partial) {
  applyLocal(partial);
  state.settings = await api.updateSettings(partial);
  applyControls();
}

async function populateShortcuts() {
  const shortcuts = await api.getEffectiveShortcuts();
  elements.shortcutList.replaceChildren();

  for (const item of shortcuts) {
    const li = document.createElement('li');
    const label = document.createElement('span');
    label.textContent = item.label;

    const key = document.createElement('kbd');
    key.textContent = (item.accelerator || '未设置').replace('Control', 'Ctrl');
    key.classList.toggle('is-fallback', item.fallback);

    li.append(label, key);
    elements.shortcutList.append(li);
  }
}

async function toggleShortcuts() {
  const willShow = elements.shortcutSection.classList.contains('hidden');

  if (willShow) {
    await populateShortcuts();
  }

  elements.shortcutSection.classList.toggle('hidden', !willShow);
  elements.shortcutButton.classList.toggle('is-active', willShow);
  reportSize();
}

function bindEvents() {
  for (const button of elements.shapeButtons) {
    button.addEventListener('click', () => update({ appearance: { shape: button.dataset.shapeOption } }));
  }

  for (const button of elements.ratioButtons) {
    button.addEventListener('click', () => {
      if (state.settings.appearance.shape !== 'circle') {
        update({ appearance: { ratio: button.dataset.ratioOption } });
      }
    });
  }

  for (const button of elements.positionButtons) {
    button.addEventListener('click', async () => {
      state.settings = await api.moveToPreset(button.dataset.position);
      applyControls();
    });
  }

  elements.mirrorButton.addEventListener('click', () => update({ appearance: { mirror: !state.settings.appearance.mirror } }));
  elements.topButton.addEventListener('click', () => update({ window: { alwaysOnTop: !state.settings.window.alwaysOnTop } }));
  elements.privacyButton.addEventListener('click', () => update({ appearance: { privacy: !state.settings.appearance.privacy } }));
  elements.clickThroughButton.addEventListener('click', () => api.setClickThrough(!state.settings.window.clickThrough));
  elements.closeButton.addEventListener('click', () => api.quitApp());
  elements.shortcutButton.addEventListener('click', toggleShortcuts);

  elements.opacityRange.addEventListener('input', (event) => update({ appearance: { opacity: event.target.value / 100 } }));
  elements.filterSelect.addEventListener('change', (event) => update({ appearance: { filter: event.target.value } }));
  elements.cameraSelect.addEventListener('change', (event) => update({ camera: { deviceId: event.target.value || null } }));

  let pointerInside = false;
  let focusInside = false;
  const reportHover = () => api.hoverChange(pointerInside || focusInside);

  document.body.addEventListener('mouseenter', () => {
    pointerInside = true;
    reportHover();
  });
  document.body.addEventListener('mouseleave', () => {
    pointerInside = false;
    reportHover();
  });
  document.body.addEventListener('focusin', () => {
    focusInside = true;
    reportHover();
  });
  document.body.addEventListener('focusout', () => {
    focusInside = false;
    setTimeout(reportHover, 0);
  });

  api.onPanelVisible((visible) => {
    elements.root.classList.toggle('is-visible', visible);
  });

  api.onSettingsChanged((settings) => {
    state.settings = settings;
    applyControls();
    renderDevices();
  });

  api.onStatus((status) => {
    elements.statusText.textContent = status.text;
    elements.root.dataset.live = String(status.live);
    elements.root.dataset.private = String(status.private);
  });

  api.onDevices((devices) => {
    state.devices = devices || [];
    renderDevices();
  });
}

async function init() {
  if (!api) {
    return;
  }

  state.settings = await api.getSettings();
  applyControls();
  renderDevices();
  bindEvents();
  reportSize();
}

init();
