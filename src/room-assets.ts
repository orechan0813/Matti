import type { AvatarId } from "./avatar";

const avatarPaths: Record<AvatarId, string> = {
  boy_guitar: "/assets/avatar_boy_guitar.png",
  girl_guitar: "/assets/avatar_girl_guitar.png",
  boy_plain: "/assets/avatar_boy_plain.png",
  girl_plain: "/assets/avatar_girl_plain.png"
};

export interface RoomAssets {
  floor: HTMLCanvasElement;
  table: HTMLCanvasElement;
  stool: HTMLCanvasElement;
  avatars: Record<AvatarId, HTMLCanvasElement>;
  sitting: {
    plain: HTMLCanvasElement;
    guitar: HTMLCanvasElement;
  };
}

let roomAssetsPromise: Promise<RoomAssets> | null = null;

async function loadCanvas(path: string, removeWhite: boolean, tileSize?: number): Promise<HTMLCanvasElement> {
  const response = await fetch(path);
  if (!response.ok) throw new Error(`Could not load map image ${path}: HTTP ${response.status}`);
  const bitmap = await createImageBitmap(new Blob([await response.arrayBuffer()]));
  try {
    const canvas = document.createElement("canvas");
    canvas.width = tileSize || bitmap.width;
    canvas.height = tileSize || bitmap.height;
    const context = canvas.getContext("2d", { willReadFrequently: removeWhite });
    if (!context) throw new Error(`Could not create an offscreen canvas for ${path}.`);
    context.imageSmoothingEnabled = false;
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    if (removeWhite) {
      const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
      for (let index = 0; index < pixels.data.length; index += 4) {
        if (pixels.data[index] > 240 && pixels.data[index + 1] > 240 && pixels.data[index + 2] > 240) {
          pixels.data[index + 3] = 0;
        }
      }
      context.putImageData(pixels, 0, 0);
    }
    return canvas;
  } finally {
    bitmap.close();
  }
}

export function loadRoomAssets(): Promise<RoomAssets> {
  roomAssetsPromise ||= Promise.all([
    loadCanvas("/assets/floor.png", false, 512),
    loadCanvas("/assets/table.png", true),
    loadCanvas("/assets/stool.png", true),
    loadCanvas(avatarPaths.boy_guitar, true),
    loadCanvas(avatarPaths.girl_guitar, true),
    loadCanvas(avatarPaths.boy_plain, true),
    loadCanvas(avatarPaths.girl_plain, true),
    loadCanvas("/assets/sit_plain.png", true),
    loadCanvas("/assets/sit_guitar.png", true)
  ]).then(([floor, table, stool, boyGuitar, girlGuitar, boyPlain, girlPlain, sittingPlain, sittingGuitar]) => ({
    floor,
    table,
    stool,
    avatars: {
      boy_guitar: boyGuitar,
      girl_guitar: girlGuitar,
      boy_plain: boyPlain,
      girl_plain: girlPlain
    },
    sitting: { plain: sittingPlain, guitar: sittingGuitar }
  }));
  return roomAssetsPromise;
}
