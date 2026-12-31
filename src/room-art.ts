import type { BoardPost, CafeTable, PlayerAvatar, User } from "./types";
import { roomToCanvas, TABLE_STOOL_OFFSETS, type RoomPoint } from "./room-geometry";
import type { RoomAssets } from "./room-assets";
import { getTableTopicSummary } from "./room-topic";

interface RoomAvatar extends Pick<PlayerAvatar, "nickname" | "avatarId" | "x" | "y" | "direction" | "movingUntil" | "sittingTableId"> {
  isMoving?: boolean;
}

const BOARD_HIT_AREA = { left: 704, top: 45, right: 954, bottom: 177 };

function drawLamp(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  const glow = ctx.createRadialGradient(x, y + 12, 4, x, y + 12, 94);
  glow.addColorStop(0, "rgba(255, 202, 105, .27)");
  glow.addColorStop(1, "rgba(255, 177, 82, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(x - 100, y - 70, 200, 190);
  ctx.fillStyle = "#60402c";
  ctx.fillRect(x - 15, y - 34, 30, 8);
  ctx.fillRect(x - 5, y - 28, 10, 25);
  ctx.fillStyle = "#f2bd61";
  ctx.fillRect(x - 12, y - 8, 24, 21);
  ctx.fillStyle = "#ffdf8a";
  ctx.fillRect(x - 6, y - 5, 12, 12);
  ctx.fillStyle = "#865034";
  ctx.fillRect(x - 19, y + 12, 38, 6);
}

function drawGuildDoors(ctx: CanvasRenderingContext2D): void {
  for (const [x, label] of [[420, "東京の間"], [542, "埼玉の間"]] as const) {
    ctx.fillStyle = "rgba(36, 20, 17, .45)";
    ctx.fillRect(x - 4, 53, 96, 132);
    ctx.fillStyle = "#39251e";
    ctx.fillRect(x, 58, 88, 125);
    ctx.fillStyle = "#805137";
    ctx.fillRect(x + 6, 64, 76, 114);
    ctx.fillStyle = "#a36d43";
    ctx.fillRect(x + 12, 70, 64, 102);
    ctx.fillStyle = "#6d462f";
    ctx.fillRect(x + 18, 77, 52, 86);
    ctx.fillStyle = "#98643c";
    ctx.fillRect(x + 22, 81, 44, 78);
    ctx.fillStyle = "#3e2a21";
    ctx.fillRect(x + 55, 119, 5, 6);
    ctx.fillStyle = "#e3b960";
    ctx.fillRect(x + 56, 120, 3, 3);
    ctx.fillStyle = "#39251e";
    ctx.fillRect(x - 9, 43, 106, 20);
    ctx.fillStyle = "#d6ad6b";
    ctx.fillRect(x - 6, 46, 100, 14);
    ctx.fillStyle = "#4a3022";
    ctx.font = "bold 11px monospace";
    ctx.textAlign = "center";
    ctx.fillText(label, x + 44, 57);
  }
  ctx.textAlign = "left";
}

function drawRoomShell(ctx: CanvasRenderingContext2D, floorTile: HTMLCanvasElement): void {
  ctx.fillStyle = "#422b25";
  ctx.fillRect(0, 0, 1000, 620);

  const wall = ctx.createLinearGradient(0, 0, 0, 204);
  wall.addColorStop(0, "#684431");
  wall.addColorStop(.58, "#7b5136");
  wall.addColorStop(1, "#51352c");
  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, 1000, 204);

  for (let x = 0; x < 1000; x += 74) {
    ctx.fillStyle = x % 148 === 0 ? "rgba(32, 21, 21, .22)" : "rgba(235, 182, 112, .06)";
    ctx.fillRect(x, 0, 4, 190);
    ctx.fillStyle = "rgba(244, 197, 130, .08)";
    ctx.fillRect(x + 10, 31 + (x % 3) * 13, 30, 2);
    ctx.fillRect(x + 26, 78 + (x % 4) * 7, 18, 2);
  }
  ctx.fillStyle = "#3e2a26";
  ctx.fillRect(0, 187, 1000, 17);
  ctx.fillStyle = "#a36b42";
  ctx.fillRect(0, 188, 1000, 5);
  ctx.fillStyle = "rgba(245, 204, 139, .2)";
  ctx.fillRect(0, 194, 1000, 2);

  const floorShadow = ctx.createLinearGradient(0, 206, 0, 230);
  floorShadow.addColorStop(0, "rgba(29, 18, 16, .82)");
  floorShadow.addColorStop(1, "rgba(29, 18, 16, 0)");
  ctx.fillStyle = "#39251e";
  ctx.fillRect(50, 194, 900, 12);
  ctx.fillStyle = "#93603b";
  ctx.fillRect(50, 194, 900, 4);
  const floorPattern = ctx.createPattern(floorTile, "repeat");
  if (!floorPattern) throw new Error("Could not create the floor image pattern.");
  ctx.fillStyle = floorPattern;
  ctx.fillRect(50, 206, 900, 414);
  ctx.fillStyle = floorShadow;
  ctx.fillRect(50, 206, 900, 24);
  ctx.fillStyle = "rgba(45, 28, 22, .45)";
  ctx.fillRect(50, 204, 8, 416);
  ctx.fillRect(942, 204, 8, 416);
  ctx.fillRect(50, 612, 900, 8);
  drawLamp(ctx, 250, 71);
  drawLamp(ctx, 655, 59);
  drawLamp(ctx, 976, 72);
  drawGuildDoors(ctx);
}

function fitBoardText(value: string, maxLength: number): string {
  const characters = Array.from(value);
  return characters.length <= maxLength ? value : `${characters.slice(0, maxLength - 1).join("")}…`;
}

function drawWallDecor(ctx: CanvasRenderingContext2D, topic: string, latestBoard?: BoardPost): void {
  // Album sleeves sit clear of the room caption.
  ctx.fillStyle = "#342924";
  ctx.fillRect(286, 47, 104, 100);
  ctx.fillStyle = "#d8b576";
  ctx.fillRect(291, 52, 94, 90);
  for (const [index, color] of ["#b75543", "#50756e", "#d0a552"].entries()) {
    const x = 297 + index * 29;
    ctx.fillStyle = "#352923";
    ctx.fillRect(x, 59, 24, 66);
    ctx.fillStyle = color;
    ctx.fillRect(x + 3, 62, 18, 60);
    ctx.fillStyle = "rgba(255, 224, 169, .68)";
    ctx.fillRect(x + 6, 68, 12, 2);
    ctx.fillStyle = "#f0d7a4";
    ctx.fillRect(x + 10, 87, 4, 4);
    ctx.fillStyle = "#382921";
    ctx.fillRect(x + 5, 112, 14, 2);
  }
  ctx.fillStyle = "#382921";
  ctx.fillRect(281, 145, 114, 7);

  // Cork board with hand-written flyers, clickable in CafeCanvas
  ctx.fillStyle = "#372820";
  ctx.fillRect(704, 45, 250, 132);
  ctx.fillStyle = "#c08c50";
  ctx.fillRect(709, 50, 240, 122);
  ctx.fillStyle = "#9d633e";
  ctx.fillRect(717, 58, 224, 105);
  ctx.fillStyle = "#bb8050";
  ctx.fillRect(721, 62, 216, 97);
  ctx.fillStyle = "#f0d7a4";
  ctx.font = "bold 15px monospace";
  ctx.fillText("KOUKOKU BOARD", 735, 82);

  ctx.fillStyle = "#f6e8c8";
  ctx.fillRect(730, 91, 83, 53);
  ctx.fillStyle = "#4d6657";
  ctx.fillRect(737, 99, 69, 5);
  ctx.fillStyle = "#514436";
  ctx.font = "bold 11px monospace";
  ctx.fillText("対バン募集", 739, 118);
  ctx.font = "9px monospace";
  ctx.fillText(latestBoard ? fitBoardText(latestBoard.bandName, 12) : "BAND WANTED", 738, 134);
  ctx.fillStyle = "#856b4b";
  ctx.font = "8px monospace";
  if (latestBoard) ctx.fillText(fitBoardText(latestBoard.body, 15), 738, 142);
  ctx.fillStyle = "#d5e0c4";
  ctx.fillRect(823, 94, 104, 49);
  ctx.fillStyle = "#415847";
  ctx.font = "bold 10px monospace";
  ctx.fillText("TODAY'S TOPIC", 829, 110);
  ctx.font = "9px monospace";
  ctx.fillText(fitBoardText(topic, 12), 830, 129);
  ctx.fillStyle = "#e9c36c";
  ctx.fillRect(743, 87, 5, 5);
  ctx.fillStyle = "#c97b5c";
  ctx.fillRect(916, 91, 5, 5);
  ctx.fillStyle = "#f4d284";
  ctx.font = "10px monospace";
  ctx.fillText("近づいてクリックで見る", 749, 157);

  // Vintage guitar and amp fill the wall between the album display and doors.
  ctx.fillStyle = "#332823";
  ctx.fillRect(372, 71, 7, 70);
  ctx.fillRect(364, 75, 23, 5);
  ctx.fillStyle = "#c17a43";
  ctx.fillRect(368, 99, 17, 26);
  ctx.fillRect(373, 83, 7, 36);
  ctx.fillStyle = "#e2c38c";
  ctx.fillRect(370, 102, 3, 19);
  ctx.fillRect(376, 102, 3, 19);
  ctx.fillStyle = "#362823";
  ctx.fillRect(397, 131, 20, 18);
  ctx.fillStyle = "#98704c";
  ctx.fillRect(399, 133, 16, 13);
  ctx.fillStyle = "#302725";
  ctx.fillRect(402, 136, 10, 8);
  ctx.fillStyle = "#e8bb61";
  ctx.fillRect(412, 134, 2, 2);
}

function drawPlant(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number): void {
  ctx.fillStyle = "rgba(42, 25, 23, .42)";
  ctx.fillRect(x - 16 * scale, y - 2 * scale, 36 * scale, 8 * scale);
  ctx.fillStyle = "#9f5538";
  ctx.fillRect(x - 13 * scale, y - 23 * scale, 28 * scale, 23 * scale);
  ctx.fillStyle = "#d59057";
  ctx.fillRect(x - 10 * scale, y - 20 * scale, 22 * scale, 3 * scale);
  ctx.fillStyle = "#497152";
  ctx.fillRect(x - 2 * scale, y - 58 * scale, 5 * scale, 38 * scale);
  ctx.fillRect(x - 16 * scale, y - 48 * scale, 18 * scale, 5 * scale);
  ctx.fillRect(x - 21 * scale, y - 54 * scale, 7 * scale, 13 * scale);
  ctx.fillRect(x + 2 * scale, y - 45 * scale, 18 * scale, 5 * scale);
  ctx.fillRect(x + 15 * scale, y - 52 * scale, 7 * scale, 14 * scale);
  ctx.fillStyle = "#79a36f";
  ctx.fillRect(x - 14 * scale, y - 51 * scale, 9 * scale, 5 * scale);
  ctx.fillRect(x + 7 * scale, y - 48 * scale, 9 * scale, 5 * scale);
}

function drawRecordCabinet(ctx: CanvasRenderingContext2D): void {
  const point = roomToCanvas({ x: 15, y: 19 }, 1000, 620);
  ctx.fillStyle = "rgba(43, 24, 21, .46)";
  ctx.fillRect(point.x - 48, point.y + 7, 100, 9);
  ctx.fillStyle = "#51352a";
  ctx.fillRect(point.x - 42, point.y - 43, 86, 45);
  ctx.fillStyle = "#a56b43";
  ctx.fillRect(point.x - 38, point.y - 40, 78, 38);
  ctx.fillStyle = "#3e2d27";
  ctx.fillRect(point.x - 34, point.y - 35, 70, 28);
  for (let record = 0; record < 7; record++) {
    ctx.fillStyle = ["#d59b5b", "#77917a", "#c77456", "#d8c28e"][record % 4];
    ctx.fillRect(point.x - 30 + record * 9, point.y - 34, 6, 22);
    ctx.fillStyle = "rgba(255, 232, 179, .48)";
    ctx.fillRect(point.x - 29 + record * 9, point.y - 32, 2, 13);
  }
  ctx.fillStyle = "#dfbc81";
  ctx.fillRect(point.x - 39, point.y - 4, 80, 5);
  ctx.fillStyle = "#4b3025";
  ctx.fillRect(point.x - 46, point.y + 1, 95, 10);
  ctx.fillStyle = "#bb8051";
  ctx.fillRect(point.x - 46, point.y + 1, 95, 3);
  ctx.fillStyle = "#332823";
  ctx.fillRect(point.x + 14, point.y - 26, 19, 20);
  ctx.fillStyle = "#b2804b";
  ctx.fillRect(point.x + 17, point.y - 23, 13, 14);
  ctx.fillStyle = "#352b25";
  ctx.fillRect(point.x + 19, point.y - 20, 9, 10);
  ctx.fillStyle = "#e7bb67";
  ctx.fillRect(point.x + 21, point.y - 24, 2, 2);
  ctx.fillStyle = "#edc694";
  ctx.fillRect(point.x - 10, point.y - 25, 8, 8);
  ctx.fillStyle = "#4b3329";
  ctx.fillRect(point.x - 12, point.y - 28, 12, 4);
  ctx.fillStyle = "#6b4937";
  ctx.fillRect(point.x - 13, point.y - 16, 14, 10);
  ctx.fillStyle = "#d2ab78";
  ctx.fillRect(point.x - 9, point.y - 23, 2, 2);
}

function drawAmp(ctx: CanvasRenderingContext2D): void {
  const point = roomToCanvas({ x: 87, y: 76 }, 1000, 620);
  const scale = .72 + point.y / 620 * .23;
  ctx.fillStyle = "rgba(37, 22, 22, .45)";
  ctx.fillRect(point.x - 36 * scale, point.y + 3, 73 * scale, 8 * scale);
  ctx.fillStyle = "#342925";
  ctx.fillRect(point.x - 31 * scale, point.y - 57 * scale, 63 * scale, 58 * scale);
  ctx.fillStyle = "#916344";
  ctx.fillRect(point.x - 27 * scale, point.y - 53 * scale, 55 * scale, 49 * scale);
  ctx.fillStyle = "#332b27";
  ctx.fillRect(point.x - 20 * scale, point.y - 45 * scale, 41 * scale, 35 * scale);
  for (let line = 0; line < 6; line++) {
    ctx.fillStyle = line % 2 ? "#55443a" : "#796149";
    ctx.fillRect(point.x - 17 * scale, point.y - (42 - line * 5) * scale, 35 * scale, 2 * scale);
  }
  ctx.fillStyle = "#f0bf61";
  ctx.fillRect(point.x + 14 * scale, point.y - 50 * scale, 4 * scale, 4 * scale);
}

function drawBarrel(ctx: CanvasRenderingContext2D, point: RoomPoint, scale: number): void {
  ctx.fillStyle = "rgba(37, 22, 22, .45)";
  ctx.beginPath();
  ctx.ellipse(point.x, point.y + 3 * scale, 29 * scale, 8 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#493026";
  ctx.fillRect(point.x - 25 * scale, point.y - 42 * scale, 50 * scale, 44 * scale);
  ctx.fillStyle = "#875433";
  ctx.fillRect(point.x - 21 * scale, point.y - 40 * scale, 42 * scale, 37 * scale);
  ctx.fillStyle = "#b47a49";
  ctx.fillRect(point.x - 13 * scale, point.y - 39 * scale, 4 * scale, 35 * scale);
  ctx.fillRect(point.x + 9 * scale, point.y - 39 * scale, 4 * scale, 35 * scale);
  ctx.fillStyle = "#c39a63";
  ctx.fillRect(point.x - 24 * scale, point.y - 34 * scale, 48 * scale, 4 * scale);
  ctx.fillRect(point.x - 24 * scale, point.y - 10 * scale, 48 * scale, 4 * scale);
  ctx.fillStyle = "#62402e";
  ctx.beginPath();
  ctx.ellipse(point.x, point.y - 41 * scale, 24 * scale, 7 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#a36b40";
  ctx.beginPath();
  ctx.ellipse(point.x, point.y - 42 * scale, 19 * scale, 5 * scale, 0, 0, Math.PI * 2);
  ctx.fill();
}

function drawTavernCorner(ctx: CanvasRenderingContext2D): void {
  const point = roomToCanvas({ x: 13, y: 78 }, 1000, 620);
  const scale = .8 + point.y / 620 * .18;
  drawBarrel(ctx, { x: point.x - 12, y: point.y }, scale);
  drawPlant(ctx, point.x + 43 * scale, point.y + 2, .56 * scale);
}

function drawRug(ctx: CanvasRenderingContext2D, x: number, y: number): void {
  ctx.fillStyle = "rgba(33, 18, 17, .45)";
  ctx.fillRect(x - 88, y - 45, 176, 100);
  ctx.fillStyle = "#71302f";
  ctx.fillRect(x - 86, y - 48, 172, 96);
  ctx.fillStyle = "#a64c40";
  ctx.fillRect(x - 78, y - 40, 156, 80);
  ctx.fillStyle = "#a64c40";
  ctx.fillRect(x - 72, y - 34, 144, 3);
  ctx.fillStyle = "#d4a25f";
  ctx.fillRect(x - 72, y + 31, 144, 2);
  ctx.fillStyle = "rgba(235, 190, 112, .45)";
  for (let mark = -60; mark <= 60; mark += 20) {
    ctx.fillRect(x + mark, y - 18, 4, 4);
    ctx.fillRect(x + mark, y + 16, 4, 4);
  }
}

function drawTopicBubble(ctx: CanvasRenderingContext2D, x: number, rugTop: number, topic: string): void {
  const maxWidth = 250;
  const paddingX = 12;
  const paddingY = 6;
  const lineHeight = 12;
  ctx.font = "bold 10px sans-serif";
  const lines: string[] = [];
  let line = "";
  for (const character of Array.from(topic)) {
    const next = line + character;
    if (line && ctx.measureText(next).width > maxWidth - paddingX * 2) {
      lines.push(line);
      line = character;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  if (lines.length > 1 && /^[！!?。』」…]+$/u.test(lines[lines.length - 1])) {
    const previousLine = Array.from(lines[lines.length - 2]);
    const movedCharacter = previousLine.pop();
    if (movedCharacter) {
      lines[lines.length - 2] = previousLine.join("");
      lines[lines.length - 1] = movedCharacter + lines[lines.length - 1];
    }
  }
  if (lines.length > 2) {
    lines.length = 2;
    lines[1] = `${Array.from(lines[1]).slice(0, 15).join("")}…`;
  }
  const width = Math.min(maxWidth, Math.max(148, ...lines.map((text) => ctx.measureText(text).width + paddingX * 2)));
  const height = lines.length * lineHeight + paddingY * 2;
  const left = x - width / 2;
  const top = rugTop - height - 13;

  ctx.save();
  ctx.shadowColor = "rgba(25, 16, 13, .58)";
  ctx.shadowBlur = 0;
  ctx.shadowOffsetX = 3;
  ctx.shadowOffsetY = 4;
  ctx.fillStyle = "#39251e";
  ctx.strokeStyle = "#e0b66f";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(left, top, width, height, 8);
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x - 7, top + height - 1);
  ctx.lineTo(x, rugTop - 1);
  ctx.lineTo(x + 7, top + height - 1);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#fff0cb";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  lines.forEach((text, index) => ctx.fillText(text, x, top + paddingY + lineHeight * (index + .5)));
  ctx.restore();
}

function drawStoolImage(ctx: CanvasRenderingContext2D, image: HTMLCanvasElement, point: RoomPoint, width: number, height: number): void {
  ctx.fillStyle = "rgba(43, 25, 21, .42)";
  ctx.beginPath();
  ctx.ellipse(point.x, point.y + height * .35, width * .28, height * .1, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.drawImage(image, point.x - width / 2, point.y - height / 2, width, height);
}

function drawTable(ctx: CanvasRenderingContext2D, table: CafeTable, assets: RoomAssets): void {
  const center = roomToCanvas(table, 1000, 620);
  ctx.drawImage(assets.table, center.x - 64, center.y - 64, 128, 128);
  const glow = ctx.createRadialGradient(center.x, center.y - 12, 1, center.x, center.y - 12, 42);
  glow.addColorStop(0, "rgba(255, 220, 136, .4)");
  glow.addColorStop(1, "rgba(255, 195, 91, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(center.x - 42, center.y - 54, 84, 76);
  ctx.fillStyle = "#f4e3b9";
  ctx.fillRect(center.x - 16, center.y - 23, 32, 18);
  ctx.fillStyle = "#a7513e";
  ctx.fillRect(center.x - 12, center.y - 20, 24, 2);
  ctx.fillStyle = "#70422f";
  ctx.font = "bold 8px monospace";
  ctx.textAlign = "center";
  ctx.fillText("お題・2択", center.x, center.y - 9);
  ctx.textAlign = "left";
}

function drawTableRug(ctx: CanvasRenderingContext2D, table: CafeTable): void {
  const center = roomToCanvas(table, 1000, 620);
  drawRug(ctx, center.x, center.y);
}

function drawTableTopicBubble(ctx: CanvasRenderingContext2D, table: CafeTable): void {
  const center = roomToCanvas(table, 1000, 620);
  drawTopicBubble(ctx, center.x, center.y - 48, getTableTopicSummary(table));
}

function drawAvatar(
  ctx: CanvasRenderingContext2D,
  avatar: RoomAvatar,
  tables: CafeTable[],
  assets: RoomAssets,
  animationFrame: number
): void {
  const sittingTable = avatar.sittingTableId ? tables.find((table) => table.id === avatar.sittingTableId) : undefined;
  const point = roomToCanvas(avatar, 1000, 620);
  ctx.fillStyle = "rgba(42, 22, 20, .38)";
  ctx.beginPath();
  ctx.ellipse(point.x, point.y - 3, 14, 5, 0, 0, Math.PI * 2);
  ctx.fill();

  if (sittingTable) {
    const guitar = avatar.avatarId.endsWith("_guitar");
    const female = avatar.avatarId.startsWith("girl_");
    const facesRight = avatar.x <= sittingTable.x;
    const sheet = guitar ? assets.sitting.guitar : assets.sitting.plain;
    const halfWidth = sheet.width / 2;
    const sourceX = female ? halfWidth : 0;
    const flip = female === facesRight;
    const width = 64;
    const height = 64;
    ctx.save();
    if (flip) {
      ctx.translate(point.x, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(
      sheet,
      sourceX,
      0,
      halfWidth,
      sheet.height,
      (flip ? -width / 2 : point.x - width / 2),
      point.y - height,
      width,
      height
    );
    ctx.restore();
    return;
  }

  const image = assets.avatars[avatar.avatarId];
  const cellWidth = image.width / 3;
  const cellHeight = image.height / 2;
  const column = avatar.direction === "up" ? 2 : avatar.direction === "left" || avatar.direction === "right" ? 1 : 0;
  const row = (avatar.isMoving ?? avatar.movingUntil > Date.now()) && animationFrame % 2 === 1 ? 1 : 0;
  const destinationWidth = 64;
  const destinationHeight = 64;
  const drawSprite = (destinationX: number) => ctx.drawImage(
    image,
    column * cellWidth,
    row * cellHeight,
    cellWidth,
    cellHeight,
    destinationX,
    point.y - destinationHeight,
    destinationWidth,
    destinationHeight
  );
  if (avatar.direction === "left") {
    ctx.save();
    ctx.translate(point.x, 0);
    ctx.scale(-1, 1);
    drawSprite(-destinationWidth / 2);
    ctx.restore();
  } else {
    drawSprite(point.x - destinationWidth / 2);
  }

}

function drawAvatarName(ctx: CanvasRenderingContext2D, avatar: RoomAvatar): void {
  const point = roomToCanvas(avatar, 1000, 620);
  ctx.fillStyle = "#fff0cf";
  ctx.font = "bold 10px monospace";
  ctx.textAlign = "center";
  ctx.fillText(avatar.nickname, point.x, point.y - 67);
  ctx.textAlign = "left";
}

function drawFloorWatermark(ctx: CanvasRenderingContext2D, user: User): void {
  ctx.save();
  ctx.globalAlpha = .12;
  ctx.fillStyle = "#34281f";
  ctx.font = "bold 11px monospace";
  ctx.textAlign = "center";
  for (let y = 288; y < 610; y += 132) {
    for (let x = 190; x < 900; x += 360) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(-.08);
      ctx.fillText(`${user.schoolName} · ${user.id}`, 0, 0);
      ctx.restore();
    }
  }
  ctx.restore();
  ctx.textAlign = "left";
}

export function drawCafeRoom(
  ctx: CanvasRenderingContext2D,
  tables: CafeTable[],
  boards: BoardPost[],
  user: User,
  position: RoomPoint,
  players: RoomAvatar[],
  sittingTableId: string | null,
  assets: RoomAssets,
  moving: boolean,
  facing: RoomAvatar["direction"],
  animationFrame: number
): void {
  ctx.imageSmoothingEnabled = false;
  drawRoomShell(ctx, assets.floor);
  drawFloorWatermark(ctx, user);
  const currentTopic = tables.find((table) => table.currentTopic)?.currentTopic || tables[0]?.poll.question || "音をならそう!";
  drawWallDecor(ctx, currentTopic, boards[0]);
  tables.forEach((table) => drawTableRug(ctx, table));

  const avatars: RoomAvatar[] = [
    ...players,
    {
      nickname: user.nickname,
      avatarId: user.avatarId,
      ...position,
      direction: facing,
      movingUntil: 0,
      sittingTableId,
      isMoving: moving
    }
  ];
  const cabinetPoint = roomToCanvas({ x: 15, y: 19 }, 1000, 620);
  const depthLayers = [
    { depth: 19 + 11 / 4.16, draw: () => drawRecordCabinet(ctx) },
    ...[-31, 30].map((xOffset) => ({
      depth: 19 + 24 / 4.16,
      draw: () => drawStoolImage(ctx, assets.stool, { x: cabinetPoint.x + xOffset, y: cabinetPoint.y + 24 }, 42, 42)
    })),
    { depth: 5, draw: () => drawPlant(ctx, 854, 224, .78) },
    { depth: 78, draw: () => drawTavernCorner(ctx) },
    { depth: 76, draw: () => drawAmp(ctx) },
    ...tables.map((table) => ({ depth: table.y, draw: () => drawTable(ctx, table, assets) })),
    ...tables.flatMap((table) => TABLE_STOOL_OFFSETS.map((offset) => ({
      depth: table.y + offset.y,
      draw: () => drawStoolImage(
        ctx,
        assets.stool,
        roomToCanvas({ x: table.x + offset.x, y: table.y + offset.y }, 1000, 620),
        42,
        42
      )
    }))),
    ...avatars.map((avatar) => ({
      depth: avatar.y,
      draw: () => drawAvatar(ctx, avatar, tables, assets, animationFrame)
    }))
  ].sort((a, b) => a.depth - b.depth);
  depthLayers.forEach((layer) => layer.draw());
  tables.forEach((table) => drawTableTopicBubble(ctx, table));
  avatars.forEach((avatar) => drawAvatarName(ctx, avatar));
  ctx.textAlign = "left";
}

export function isBoardHit(point: RoomPoint): boolean {
  return point.x >= BOARD_HIT_AREA.left && point.x <= BOARD_HIT_AREA.right
    && point.y >= BOARD_HIT_AREA.top && point.y <= BOARD_HIT_AREA.bottom;
}
