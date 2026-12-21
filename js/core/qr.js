import qrcode from "../vendor/qrcode.mjs";

export function renderQr(container, value) {
  container.replaceChildren();
  const qr = qrcode(0, "L");
  qr.addData(value, "Byte");
  qr.make();

  const count = qr.getModuleCount();
  const quiet = 4;
  const scale = Math.max(2, Math.floor(320 / (count + quiet * 2)));
  const size = (count + quiet * 2) * scale;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", "QR code containing a TerraNet connection code");
  const context = canvas.getContext("2d", { alpha: false });
  context.fillStyle = "#ffffff";
  context.fillRect(0, 0, size, size);
  context.fillStyle = "#101827";
  for (let row = 0; row < count; row += 1) {
    for (let col = 0; col < count; col += 1) {
      if (qr.isDark(row, col)) {
        context.fillRect((col + quiet) * scale, (row + quiet) * scale, scale, scale);
      }
    }
  }
  canvas.style.width = "min(100%, 320px)";
  canvas.style.height = "auto";
  canvas.style.imageRendering = "pixelated";
  container.append(canvas);
}

export async function scanQr(video, onValue, onStatus = () => {}) {
  if (!("BarcodeDetector" in window)) {
    throw new Error("QR scanning is not supported by this browser. Use the paste field instead.");
  }
  const detector = new BarcodeDetector({ formats: ["qr_code"] });
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Camera access is unavailable. Use the paste field instead.");
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    video: { facingMode: { ideal: "environment" } },
    audio: false
  });
  video.srcObject = stream;
  await video.play();
  let stopped = false;
  let frame = 0;
  const stop = () => {
    stopped = true;
    cancelAnimationFrame(frame);
    stream.getTracks().forEach((track) => track.stop());
    video.srcObject = null;
  };
  const detect = async () => {
    if (stopped) return;
    try {
      const codes = await detector.detect(video);
      const result = codes.find((code) => code.rawValue);
      if (result) {
        stop();
        onValue(result.rawValue);
        return;
      }
    } catch (error) {
      stop();
      onStatus(error.message || "Could not read this QR code.");
      return;
    }
    frame = requestAnimationFrame(detect);
  };
  frame = requestAnimationFrame(detect);
  return stop;
}
