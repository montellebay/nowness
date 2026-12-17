// takePhoto() resolves with one photo, several (chosen from the phone's photos), or null.
// An in-app camera, so a photo can be taken without leaving the page or stopping the recording.
// Falls back to the phone's own camera or photo picker when the browser can't show a viewfinder here.

const $ = id => document.getElementById(id);
let stream = null, facing = 'environment', done = null;

export function takePhoto({ listening = false } = {}) {
  return new Promise(resolve => {
    done = resolve;
    $('camNote').hidden = !listening;
    $('camera').hidden = false;
    document.body.classList.add('camera-open');
    startStream().catch(() => { close(null); pickFile(true).then(resolve); done = null; });
  });
}

async function startStream() {
  stopStream();
  stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1440 } }, audio: false,
  });
  const v = $('viewfinder');
  v.srcObject = stream;
  await v.play().catch(() => {});
}

function stopStream() {
  stream?.getTracks().forEach(t => t.stop());
  stream = null;
}

function close(result) {
  stopStream();
  $('viewfinder').srcObject = null;
  $('camera').hidden = true;
  document.body.classList.remove('camera-open');
  const d = done;
  done = null;
  d?.(result);
}

async function capture() {
  const track = stream?.getVideoTracks()[0];
  if (!track) return;
  $('shutter').disabled = true;
  flash();
  let blob = null;
  try {
    // Full-resolution still where the browser offers it (Chrome on Android).
    if ('ImageCapture' in window) blob = await new ImageCapture(track).takePhoto();
  } catch {}
  if (!blob) {
    const v = $('viewfinder');
    const c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0);
    blob = await new Promise(r => c.toBlob(r, 'image/jpeg', 0.9));
  }
  $('shutter').disabled = false;
  close(blob);
}

function flash() {
  const f = $('camFlash');
  f.classList.remove('go');
  void f.offsetWidth;
  f.classList.add('go');
}

// The phone's own picker. capture=true asks for the camera directly.
export function pickFile(capture) {
  return new Promise(resolve => {
    const input = $('photoFile');
    if (capture) input.setAttribute('capture', 'environment'); else input.removeAttribute('capture');
    input.multiple = !capture;
    input.value = '';
    let settled = false;
    const finish = f => { if (!settled) { settled = true; resolve(f || null); } };
    input.onchange = () => finish(capture ? input.files[0] : [...input.files]);
    input.oncancel = () => finish(null);
    input.click();
  });
}

$('shutter').onclick = capture;
$('camClose').onclick = () => close(null);
$('camFlip').onclick = () => { facing = facing === 'environment' ? 'user' : 'environment'; startStream().catch(() => {}); };
$('camLibrary').onclick = async () => {
  const d = done;
  done = null;
  stopStream();
  const f = await pickFile(false);
  done = d;
  if (f?.length) close(f); else startStream().catch(() => close(null));
};
