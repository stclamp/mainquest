import { coverTint } from "@mainquest/domain";
import { useEffect, useState } from "react";

const SAMPLE_SIZE = 16;

/** Read in the browser, which has the cover anyway: a server would need an image decoder. */
function readTint(image: HTMLImageElement): string | undefined {
  const canvas = document.createElement("canvas");
  canvas.width = SAMPLE_SIZE;
  canvas.height = SAMPLE_SIZE;
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
  return coverTint(context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data);
}

export function useCoverTint(coverUrl: string | null): string | undefined {
  const [tint, setTint] = useState<string>();

  useEffect(() => {
    if (coverUrl === null) return;
    const image = new Image();
    image.onload = () => {
      setTint(readTint(image));
    };
    image.src = coverUrl;
    return () => {
      image.onload = null;
    };
  }, [coverUrl]);

  return tint;
}
