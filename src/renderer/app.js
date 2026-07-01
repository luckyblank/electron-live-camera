const api = window.cameraOverlay;

const shapeLabels = {
  circle: '圆形',
  rounded: '圆角',
  rectangle: '矩形'
};

const FILTERS = {
  none: 'none',
  soft: 'brightness(1.06) contrast(1.02) saturate(1.06) blur(0.4px)',
  bright: 'brightness(1.16) contrast(1.05)',
  lowlight: 'brightness(1.4) contrast(1.12) saturate(1.1)',
  mono: 'grayscale(1) contrast(1.05)',
  warm: 'sepia(0.22) saturate(1.18) brightness(1.05)'
};

const appState = {
  settings: null,
  stream: null,
  devices: [],
  resizeFrame: null,
  wheelFrame: null,
  dragFrame: null,
  toastTimer: null,
  onboardingOpen: false,
  obIndex: 0
};

const elements = {
  shell: document.querySelector('.app-shell'),
  cameraFrame: document.querySelector('.camera-frame'),
  video: document.querySelector('#cameraVideo'),
  privacyMask: document.querySelector('#privacyMask'),
  loadingState: document.querySelector('#loadingState'),
  emptyState: document.querySelector('#emptyState'),
  stateTitle: document.querySelector('#stateTitle'),
  stateMessage: document.querySelector('#stateMessage'),
  startCameraButton: document.querySelector('#startCameraButton'),
  openSettingsButton: document.querySelector('#openSettingsButton'),
  clickThroughBadge: document.querySelector('#clickThroughBadge'),
  resizeGrip: document.querySelector('#resizeGrip'),
  onboarding: document.querySelector('#onboarding'),
  obStep: document.querySelector('#obStep'),
  obTotal: document.querySelector('#obTotal'),
  obTitle: document.querySelector('#obTitle'),
  obDesc: document.querySelector('#obDesc'),
  obDots: document.querySelector('#obDots'),
  obSkip: document.querySelector('#obSkip'),
  obNext: document.querySelector('#obNext'),
  toast: document.querySelector('#toast')
};

const onboardingSteps = [
  {
    title: '欢迎使用摄像头悬浮窗',
    desc: '录屏时把摄像头画面浮在屏幕最上层。用几步了解隐藏操作。'
  },
  {
    title: '移动与缩放',
    desc: '在画面任意位置按住即可拖动窗口；滚轮可缩放大小；右下角握把也能拖动缩放。'
  },
  {
    title: '双击变形',
    desc: '双击画面循环切换 圆形 / 圆角 / 矩形；镜像与比例可在控制面板中调整。'
  },
  {
    title: '悬停出面板',
    desc: '把鼠标移到画面上，控制面板会从旁边滑出：形状、比例、位置、透明度、画质滤镜、摄像头切换都在这里。'
  },
  {
    title: '隐私 · 穿透 · 快捷键',
    desc: '面板里的眼睛可临时遮挡画面（不退出）；点击穿透让鼠标穿过窗口录屏；键盘按钮查看全局快捷键；任务栏托盘图标可显示/隐藏与退出。'
  }
];

function showToast(message) {
  window.clearTimeout(appState.toastTimer);
  elements.toast.textContent = message;
  elements.toast.classList.add('is-visible');
  appState.toastTimer = window.setTimeout(() => {
    elements.toast.classList.remove('is-visible');
  }, 1800);
}

function broadcastStatus() {
  const isPrivate = Boolean(appState.settings?.appearance?.privacy);
  const live = Boolean(appState.stream);
  const text = isPrivate ? '画面已遮挡' : live ? '画面已开启' : '等待权限';

  elements.shell.classList.toggle('is-live', live);
  api.setStatus({ text, live, private: isPrivate });
}

function showLoading(visible) {
  elements.loadingState.classList.toggle('is-visible', visible);
}

function showState(title, message, { retryText = '重试', showSettings = false } = {}) {
  elements.stateTitle.textContent = title;
  elements.stateMessage.textContent = message;
  elements.startCameraButton.textContent = retryText;
  elements.openSettingsButton.classList.toggle('hidden', !showSettings);
  elements.emptyState.classList.add('is-visible');
}

function hideState() {
  elements.emptyState.classList.remove('is-visible');
}

function stopCurrentStream() {
  if (!appState.stream) {
    return;
  }

  for (const track of appState.stream.getTracks()) {
    track.stop();
  }

  appState.stream = null;
}

function getCameraConstraints() {
  const deviceId = appState.settings?.camera?.deviceId;
  const video = {
    width: { ideal: 1280 },
    height: { ideal: 720 },
    frameRate: { ideal: 30 }
  };

  if (deviceId) {
    video.deviceId = { exact: deviceId };
  }

  return { video, audio: false };
}

async function refreshDevices() {
  if (!navigator.mediaDevices?.enumerateDevices) {
    return;
  }

  const devices = await navigator.mediaDevices.enumerateDevices();
  const cameras = devices
    .filter((device) => device.kind === 'videoinput')
    .map((device, index) => ({ deviceId: device.deviceId, label: device.label || `摄像头 ${index + 1}` }));

  api.setDevices(cameras);
}

function getFriendlyCameraError(error) {
  const errorMap = {
    NotAllowedError: { message: '摄像头权限被拒绝，请在系统设置中允许应用访问摄像头。', showSettings: true },
    NotFoundError: { message: '没有检测到可用摄像头，请连接设备后重试。' },
    NotReadableError: { message: '摄像头可能被其他应用占用，请关闭占用摄像头的软件后重试。' },
    OverconstrainedError: { message: '选中的摄像头不可用，已切回默认摄像头。' },
    SecurityError: { message: '系统安全策略阻止了摄像头访问。', showSettings: true }
  };

  return errorMap[error.name] || { message: `摄像头启动失败：${error.message || error.name}` };
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    showState('无法访问摄像头', '当前环境不支持摄像头访问，请确认系统和 Electron 运行环境。');
    broadcastStatus();
    return;
  }

  showLoading(true);
  elements.startCameraButton.disabled = true;

  try {
    stopCurrentStream();
    const stream = await navigator.mediaDevices.getUserMedia(getCameraConstraints());
    appState.stream = stream;
    elements.video.srcObject = stream;
    await elements.video.play();

    stream.getVideoTracks().forEach((track) => {
      track.addEventListener('ended', () => {
        stopCurrentStream();
        showState('摄像头已断开', '摄像头连接中断，请检查设备后重试。');
        broadcastStatus();
      });
    });

    elements.video.classList.add('is-ready');
    hideState();
    broadcastStatus();
    await refreshDevices();
  } catch (error) {
    const { message, showSettings } = getFriendlyCameraError(error);

    if (error.name === 'OverconstrainedError') {
      await api.updateSettings({ camera: { deviceId: null } });
    }

    elements.video.classList.remove('is-ready');
    showState('无法开启摄像头', message, { showSettings: Boolean(showSettings) });
    broadcastStatus();
  } finally {
    showLoading(false);
    elements.startCameraButton.disabled = false;
  }
}

function applyAppearance() {
  const { appearance } = appState.settings;

  elements.shell.dataset.shape = appearance.shape;
  elements.shell.dataset.private = String(appearance.privacy);
  elements.video.classList.toggle('is-mirrored', appearance.mirror);
  elements.video.style.setProperty('--video-opacity', String(appearance.opacity));
  elements.video.style.filter = appearance.privacy ? '' : FILTERS[appearance.filter] || 'none';
}

function needsRestart(previous, next) {
  return previous?.camera?.deviceId !== next?.camera?.deviceId;
}

async function syncSettings(nextSettings) {
  const previous = appState.settings;
  appState.settings = nextSettings;
  applyAppearance();
  broadcastStatus();

  if (needsRestart(previous, nextSettings)) {
    await startCamera();
  }
}

function renderOnboardingStep() {
  const step = onboardingSteps[appState.obIndex];
  elements.obStep.textContent = String(appState.obIndex + 1);
  elements.obTotal.textContent = String(onboardingSteps.length);
  elements.obTitle.textContent = step.title;
  elements.obDesc.textContent = step.desc;
  elements.obNext.textContent = appState.obIndex === onboardingSteps.length - 1 ? '开始使用' : '下一步';

  elements.obDots.replaceChildren();
  onboardingSteps.forEach((_, index) => {
    const dot = document.createElement('span');
    dot.classList.toggle('is-active', index === appState.obIndex);
    elements.obDots.append(dot);
  });
}

function showOnboarding() {
  appState.onboardingOpen = true;
  appState.obIndex = 0;
  renderOnboardingStep();
  elements.onboarding.classList.add('is-visible');
  elements.onboarding.setAttribute('aria-hidden', 'false');
  api.hoverChange(false);
}

async function finishOnboarding() {
  appState.onboardingOpen = false;
  elements.onboarding.classList.remove('is-visible');
  elements.onboarding.setAttribute('aria-hidden', 'true');
  appState.settings = await api.updateSettings({ onboarding: { seen: true } });
}

function nextOnboarding() {
  if (appState.obIndex >= onboardingSteps.length - 1) {
    finishOnboarding();
    return;
  }

  appState.obIndex += 1;
  renderOnboardingStep();
}

function bindWindowDrag() {
  const interactive = '.resize-grip, .state-card, .state-card *, .onboarding, .onboarding *, button, select, input, a';
  const DRAG_THRESHOLD = 4;

  let armed = false;
  let dragging = false;
  let startX = 0;
  let startY = 0;

  elements.shell.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || event.target.closest(interactive)) {
      return;
    }

    armed = true;
    startX = event.screenX;
    startY = event.screenY;
  });

  elements.shell.addEventListener('pointermove', (event) => {
    if (!armed) {
      return;
    }

    if (!dragging) {
      if (Math.hypot(event.screenX - startX, event.screenY - startY) < DRAG_THRESHOLD) {
        return;
      }

      dragging = true;
      elements.shell.classList.add('is-dragging');
      elements.shell.setPointerCapture(event.pointerId);
      api.dragStart();
    }

    if (appState.dragFrame) {
      return;
    }

    appState.dragFrame = requestAnimationFrame(() => {
      appState.dragFrame = null;
      api.dragMove();
    });
  });

  const endDrag = (event) => {
    armed = false;

    if (dragging) {
      dragging = false;
      elements.shell.classList.remove('is-dragging');
      api.dragEnd();
    }

    if (elements.shell.hasPointerCapture?.(event.pointerId)) {
      elements.shell.releasePointerCapture(event.pointerId);
    }
  };

  elements.shell.addEventListener('pointerup', endDrag);
  elements.shell.addEventListener('pointercancel', endDrag);
}

function bindResizeGrip() {
  let startX = 0;
  let startWidth = 0;
  let dragging = false;

  elements.resizeGrip.addEventListener('pointerdown', (event) => {
    dragging = true;
    startX = event.screenX;
    startWidth = appState.settings.window.width;
    elements.resizeGrip.setPointerCapture(event.pointerId);
    event.preventDefault();
    event.stopPropagation();
  });

  elements.resizeGrip.addEventListener('pointermove', (event) => {
    if (!dragging || appState.resizeFrame) {
      return;
    }

    const targetWidth = startWidth + (event.screenX - startX);
    appState.resizeFrame = requestAnimationFrame(async () => {
      appState.resizeFrame = null;
      appState.settings = await api.setWidth(targetWidth);
    });
  });

  const stopDrag = (event) => {
    dragging = false;
    if (elements.resizeGrip.hasPointerCapture(event.pointerId)) {
      elements.resizeGrip.releasePointerCapture(event.pointerId);
    }
  };

  elements.resizeGrip.addEventListener('pointerup', stopDrag);
  elements.resizeGrip.addEventListener('pointercancel', stopDrag);
}

async function cycleShape() {
  const shapes = Object.keys(shapeLabels);
  const currentIndex = shapes.indexOf(appState.settings.appearance.shape);
  const nextShape = shapes[(currentIndex + 1) % shapes.length];

  appState.settings = await api.updateSettings({ appearance: { shape: nextShape } });
  applyAppearance();
  showToast(`已切换为${shapeLabels[nextShape]}画面`);
}

async function togglePrivacy() {
  const privacy = !appState.settings.appearance.privacy;
  appState.settings = await api.updateSettings({ appearance: { privacy } });
  applyAppearance();
  broadcastStatus();
  showToast(privacy ? '画面已遮挡，程序仍在运行' : '画面已恢复');
}

async function toggleMirror() {
  const mirror = !appState.settings.appearance.mirror;
  appState.settings = await api.updateSettings({ appearance: { mirror } });
  applyAppearance();
  showToast(mirror ? '镜像已开启' : '镜像已关闭');
}

async function handleShortcut(action) {
  const actions = {
    cycleShape,
    toggleMirror,
    togglePrivacy,
    increaseSize: async () => {
      await api.resizeBy(32);
      showToast('窗口已放大');
    },
    decreaseSize: async () => {
      await api.resizeBy(-32);
      showToast('窗口已缩小');
    }
  };

  await actions[action]?.();
}

function bindHover() {
  document.documentElement.addEventListener('mouseenter', () => {
    if (!appState.onboardingOpen) {
      api.hoverChange(true);
    }
  });
  document.documentElement.addEventListener('mouseleave', () => api.hoverChange(false));
}

function bindEvents() {
  elements.startCameraButton.addEventListener('click', startCamera);
  elements.openSettingsButton.addEventListener('click', () => api.openCameraSettings());
  elements.obNext.addEventListener('click', nextOnboarding);
  elements.obSkip.addEventListener('click', finishOnboarding);

  elements.cameraFrame.addEventListener('dblclick', cycleShape);

  elements.shell.addEventListener('wheel', (event) => {
    event.preventDefault();

    if (appState.wheelFrame) {
      return;
    }

    appState.wheelFrame = requestAnimationFrame(() => {
      appState.wheelFrame = null;
      api.resizeBy(event.deltaY < 0 ? 24 : -24);
    });
  }, { passive: false });

  bindResizeGrip();
  bindWindowDrag();
  bindHover();

  api.onShortcut(handleShortcut);
  api.onSettingsChanged(syncSettings);
  api.onClickThroughChanged((value) => {
    elements.shell.dataset.clickthrough = String(value);
    showToast(value ? '点击穿透已开启' : '点击穿透已关闭');
  });
}

async function init() {
  if (!api) {
    showState('应用接口不可用', '预加载脚本没有成功注入，请检查 Electron 配置。');
    return;
  }

  appState.settings = await api.getSettings();
  elements.shell.dataset.clickthrough = String(appState.settings.window.clickThrough);
  applyAppearance();
  bindEvents();

  if (!appState.settings.onboarding?.seen) {
    showOnboarding();
  }

  await startCamera();
}

init();
