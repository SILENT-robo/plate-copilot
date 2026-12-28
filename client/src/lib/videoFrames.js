/**
 * Extract evenly spaced JPEG keyframes from a browser File/Blob video using an offscreen <video> + <canvas>.
 * Revokes the temporary video object URL cleanly in all cases.
 * @param {File | Blob} file
 * @param {{ maxFrames?: number, maxWidth?: number, quality?: number }} [options]
 * @returns {Promise<{ frames: Array<{ blob: Blob, previewUrl: string, timeSec: number }>, durationSec: number }>}
 */
export async function extractVideoKeyframes(
  file,
  { maxFrames = 8, maxWidth = 960, quality = 0.78 } = {}
) {
  if (!file) {
    throw new Error("Please select a video file.");
  }

  const safeMaxFrames = Math.max(1, Math.min(20, Math.round(maxFrames)));
  const safeMaxWidth = Math.max(160, Math.round(maxWidth));
  const safeQuality = Math.min(1, Math.max(0.1, quality));

  const videoUrl = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";

  try {
    await new Promise((resolve, reject) => {
      const timeoutId = setTimeout(() => {
        cleanup();
        reject(new Error("Timed out while loading video metadata."));
      }, 15000);

      function cleanup() {
        clearTimeout(timeoutId);
        video.removeEventListener("loadedmetadata", onLoaded);
        video.removeEventListener("error", onError);
      }

      function onLoaded() {
        cleanup();
        resolve();
      }

      function onError() {
        cleanup();
        reject(new Error("Could not read this video file. Try an MP4 or WebM clip."));
      }

      video.addEventListener("loadedmetadata", onLoaded);
      video.addEventListener("error", onError);
      video.src = videoUrl;
      video.load();
    });

    const durationSec = Number(video.duration);
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      throw new Error("Video has an invalid or unsupported duration.");
    }

    const srcWidth = video.videoWidth || 640;
    const srcHeight = video.videoHeight || 360;
    const scale = srcWidth > safeMaxWidth ? safeMaxWidth / srcWidth : 1;
    const targetWidth = Math.max(1, Math.round(srcWidth * scale));
    const targetHeight = Math.max(1, Math.round(srcHeight * scale));

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Could not create drawing canvas for video frames.");
    }

    const count = durationSec < 1 ? 1 : safeMaxFrames;
    const startSec = durationSec < 1 ? durationSec * 0.5 : durationSec * 0.05;
    const endSec = durationSec < 1 ? durationSec * 0.5 : durationSec * 0.95;
    const step = count > 1 ? (endSec - startSec) / (count - 1) : 0;

    const frames = [];
    for (let i = 0; i < count; i += 1) {
      const timeSec = Math.min(durationSec, Math.max(0, startSec + i * step));

      await new Promise((resolve, reject) => {
        const timeoutId = setTimeout(() => {
          cleanup();
          reject(new Error("Timed out while seeking video frame."));
        }, 10000);

        function cleanup() {
          clearTimeout(timeoutId);
          video.removeEventListener("seeked", onSeeked);
          video.removeEventListener("error", onError);
        }

        function onSeeked() {
          cleanup();
          resolve();
        }

        function onError() {
          cleanup();
          reject(new Error("Failed while reading a frame from the video."));
        }

        video.addEventListener("seeked", onSeeked);
        video.addEventListener("error", onError);
        video.currentTime = timeSec;
      });

      ctx.drawImage(video, 0, 0, targetWidth, targetHeight);
      const blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (result) => {
            if (result) resolve(result);
            else reject(new Error("Could not encode video frame as JPEG."));
          },
          "image/jpeg",
          safeQuality
        );
      });

      frames.push({
        blob,
        previewUrl: URL.createObjectURL(blob),
        timeSec: Math.round(timeSec * 100) / 100
      });
    }

    return {
      frames,
      durationSec: Math.round(durationSec * 100) / 100
    };
  } finally {
    video.pause?.();
    video.removeAttribute("src");
    video.load?.();
    URL.revokeObjectURL(videoUrl);
  }
}
