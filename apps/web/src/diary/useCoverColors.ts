import { coverBarColor } from "@mainquest/domain";
import { useEffect, useState } from "react";

const SAMPLE_SIZE = 16;
/** A cover read once is the same colour for the rest of the visit. */
const read = new Map<string, Promise<string | undefined>>();

function colorOf(url: string): Promise<string | undefined> {
  const known = read.get(url);
  if (known) return known;
  const pending = new Promise<string | undefined>((resolve) => {
    const image = new Image();
    image.onload = () => {
      const canvas = document.createElement("canvas");
      canvas.width = SAMPLE_SIZE;
      canvas.height = SAMPLE_SIZE;
      const context = canvas.getContext("2d");
      if (!context) {
        resolve(undefined);
        return;
      }
      context.drawImage(image, 0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
      resolve(coverBarColor(context.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE).data));
    };
    image.onerror = () => {
      resolve(undefined);
    };
    image.src = url;
  });
  read.set(url, pending);
  return pending;
}

/** The bar colour of each cover, read in the browser, which has the covers anyway. */
export function useCoverColors(urls: readonly string[]): ReadonlyMap<string, string> {
  const [colors, setColors] = useState<ReadonlyMap<string, string>>(new Map());
  const key = [...new Set(urls)].sort().join("\n");

  useEffect(() => {
    let current = true;
    const unique = key === "" ? [] : key.split("\n");
    void Promise.all(unique.map(async (url) => [url, await colorOf(url)] as const)).then(
      (pairs) => {
        if (!current) return;
        setColors(new Map(pairs.filter((pair): pair is [string, string] => pair[1] !== undefined)));
      },
    );
    return () => {
      current = false;
    };
  }, [key]);

  return colors;
}
