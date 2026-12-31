import type { BoardPost, CafeTable, PlayerAvatar, User } from "./types";
import { roomToCanvas, type RoomPoint } from "./room-geometry";

interface RoomAvatar extends Pick<PlayerAvatar, "nickname" | "avatarColor" | "x" | "y"> {
  sittingTableId?: string | null;
}

const BOARD_HIT_AREA = { left: 704, top: 45, right: 954, bottom: 177 };

function polygon(ctx: CanvasRenderingContext2D, points: RoomPoint[], fill: string): void {
  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);
  for (const point of points.slice(1)) ctx.lineTo(point.x, point.y);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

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

function drawRoomShell(ctx: CanvasRenderingContext2D): void {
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

  polygon(ctx, [
    { x: 83, y: 198 }, { x: 917, y: 198 }, { x: 1000, y: 620 }, { x: 0, y: 620 }
  ], "#593b2e");

  for (let row = 0; row < 12; row++) {
    const y = 206 + row * 35;
    const depth = (y - 198) / 422;
    const halfWidth = 417 + depth * 83;
    const left = 500 - halfWidth;
    const right = 500 + halfWidth;
    const plankHeight = 18 + depth * 10;
    for (let x = left, column = 0; x < right; x += 112 + depth * 20, column++) {
      ctx.fillStyle = (row + column) % 2 === 0 ? "#9b6845" : "#87583d";
      ctx.fillRect(x + 1, y + 2, 108 + depth * 17, plankHeight);
      ctx.fillStyle = "rgba(240, 190, 122, .16)";
      ctx.fillRect(x + 6, y + 4, 43 + depth * 5, 2);
      ctx.fillStyle = "rgba(49, 29, 26, .38)";
      ctx.fillRect(x, y + plankHeight, 110 + depth * 18, 3);
      ctx.fillRect(x + 108 + depth * 17, y, 3, plankHeight);
      ctx.fillStyle = "rgba(56, 35, 29, .45)";
      ctx.fillRect(x + 20 + (column % 3) * 13, y + 10, 17, 2);
    }
  }
  ctx.fillStyle = "rgba(255, 207, 123, .11)";
  polygon(ctx, [{ x: 372, y: 206 }, { x: 650, y: 206 }, { x: 930, y: 620 }, { x: 80, y: 620 }], "rgba(255, 207, 123, .045)");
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
  drawStool(ctx, { x: point.x - 31, y: point.y + 24 }, .28);
  drawStool(ctx, { x: point.x + 30, y: point.y + 24 }, .28);
}

function drawDrumCorner(ctx: CanvasRenderingContext2D): void {
  const point = roomToCanvas({ x: 13, y: 78 }, 1000, 620);
  const scale = .68 + point.y / 620 * .22;
  ctx.fillStyle = "rgba(41, 24, 22, .45)";
  ctx.fillRect(point.x - 43 * scale, point.y + 4, 102 * scale, 9 * scale);
  ctx.fillStyle = "#3a302a";
  ctx.fillRect(point.x - 35 * scale, point.y - 42 * scale, 72 * scale, 42 * scale);
  ctx.fillStyle = "#b86c45";
  ctx.fillRect(point.x - 31 * scale, point.y - 38 * scale, 64 * scale, 34 * scale);
  ctx.fillStyle = "#e4c99b";
  ctx.fillRect(point.x - 27 * scale, point.y - 34 * scale, 56 * scale, 26 * scale);
  ctx.fillStyle = "#6b4236";
  ctx.fillRect(point.x - 43 * scale, point.y - 53 * scale, 24 * scale, 21 * scale);
  ctx.fillRect(point.x + 14 * scale, point.y - 59 * scale, 28 * scale, 27 * scale);
  ctx.fillStyle = "#d5ad72";
  ctx.fillRect(point.x - 39 * scale, point.y - 57 * scale, 16 * scale, 6 * scale);
  ctx.fillRect(point.x + 19 * scale, point.y - 63 * scale, 18 * scale, 6 * scale);
  ctx.fillStyle = "#d6b47b";
  ctx.fillRect(point.x - 8 * scale, point.y - 69 * scale, 3 * scale, 29 * scale);
  ctx.fillRect(point.x + 2 * scale, point.y - 69 * scale, 3 * scale, 29 * scale);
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

function drawRug(ctx: CanvasRenderingContext2D, x: number, y: number, scale: number): void {
  polygon(ctx, [
    { x: x - 65 * scale, y: y + 16 * scale },
    { x: x - 45 * scale, y: y - 15 * scale },
    { x: x + 47 * scale, y: y - 15 * scale },
    { x: x + 66 * scale, y: y + 16 * scale }
  ], "#71302f");
  ctx.fillStyle = "#a64c40";
  ctx.fillRect(x - 52 * scale, y - 8 * scale, 104 * scale, 3 * scale);
  ctx.fillStyle = "#d4a25f";
  ctx.fillRect(x - 45 * scale, y + 8 * scale, 90 * scale, 2 * scale);
  ctx.fillStyle = "rgba(235, 190, 112, .45)";
  ctx.fillRect(x - 39 * scale, y - 1 * scale, 3 * scale, 3 * scale);
  ctx.fillRect(x + 36 * scale, y - 1 * scale, 3 * scale, 3 * scale);
}

function drawStool(ctx: CanvasRenderingContext2D, point: RoomPoint, depth: number): void {
  const scale = .66 + depth * .34;
  ctx.fillStyle = "rgba(43, 25, 21, .42)";
  ctx.fillRect(point.x - 10 * scale, point.y + 2 * scale, 22 * scale, 6 * scale);
  ctx.fillStyle = "#49332a";
  ctx.fillRect(point.x - 7 * scale, point.y - 8 * scale, 4 * scale, 13 * scale);
  ctx.fillRect(point.x + 4 * scale, point.y - 8 * scale, 4 * scale, 13 * scale);
  ctx.fillStyle = "#80523a";
  ctx.fillRect(point.x - 9 * scale, point.y - 15 * scale, 19 * scale, 4 * scale);
  ctx.fillStyle = "#70422f";
  ctx.fillRect(point.x - 11 * scale, point.y - 12 * scale, 23 * scale, 7 * scale);
  ctx.fillStyle = "#bd8051";
  ctx.fillRect(point.x - 8 * scale, point.y - 11 * scale, 17 * scale, 3 * scale);
}

function drawTable(ctx: CanvasRenderingContext2D, table: CafeTable): void {
  const center = roomToCanvas(table, 1000, 620);
  const depth = table.y / 100;
  const scale = .72 + depth * .34;
  drawRug(ctx, center.x, center.y, scale);
  for (const offset of [
    { x: -8, y: 7 }, { x: 8, y: 7 }, { x: -8, y: -7 },
    { x: 8, y: -7 }, { x: -16, y: 0 }, { x: 16, y: 0 }
  ]) {
    const stool = roomToCanvas({ x: table.x + offset.x, y: table.y + offset.y }, 1000, 620);
    drawStool(ctx, stool, depth);
  }

  ctx.fillStyle = "rgba(39, 23, 21, .42)";
  ctx.fillRect(center.x - 36 * scale, center.y + 6 * scale, 74 * scale, 10 * scale);
  ctx.fillStyle = "#59372c";
  ctx.fillRect(center.x - 27 * scale, center.y - 9 * scale, 8 * scale, 30 * scale);
  ctx.fillRect(center.x + 19 * scale, center.y - 9 * scale, 8 * scale, 30 * scale);
  polygon(ctx, [
    { x: center.x - 45 * scale, y: center.y - 15 * scale },
    { x: center.x - 38 * scale, y: center.y - 28 * scale },
    { x: center.x + 38 * scale, y: center.y - 28 * scale },
    { x: center.x + 45 * scale, y: center.y - 15 * scale },
    { x: center.x + 39 * scale, y: center.y - 4 * scale },
    { x: center.x - 39 * scale, y: center.y - 4 * scale }
  ], "#805035");
  polygon(ctx, [
    { x: center.x - 40 * scale, y: center.y - 16 * scale },
    { x: center.x - 34 * scale, y: center.y - 25 * scale },
    { x: center.x + 34 * scale, y: center.y - 25 * scale },
    { x: center.x + 40 * scale, y: center.y - 16 * scale },
    { x: center.x + 35 * scale, y: center.y - 8 * scale },
    { x: center.x - 35 * scale, y: center.y - 8 * scale }
  ], "#c18a57");
  ctx.fillStyle = "rgba(255, 222, 166, .35)";
  ctx.fillRect(center.x - 29 * scale, center.y - 23 * scale, 47 * scale, 2 * scale);
  ctx.fillStyle = "#efe2bf";
  ctx.font = `bold ${Math.max(9, 10 * scale)}px monospace`;
  ctx.textAlign = "center";
  ctx.fillText(table.name, center.x, center.y - 32 * scale);

  ctx.fillStyle = "#f1dfba";
  ctx.fillRect(center.x + 19 * scale, center.y - 21 * scale, 7 * scale, 9 * scale);
  ctx.fillStyle = "#884c37";
  ctx.fillRect(center.x + 20 * scale, center.y - 23 * scale, 5 * scale, 3 * scale);
  ctx.fillStyle = "#dfa65e";
  ctx.fillRect(center.x + 21 * scale, center.y - 20 * scale, 3 * scale, 4 * scale);
  const cardGlow = ctx.createRadialGradient(center.x, center.y - 18 * scale, 2, center.x, center.y - 18 * scale, 36 * scale);
  cardGlow.addColorStop(0, "rgba(255, 218, 125, .32)");
  cardGlow.addColorStop(1, "rgba(255, 193, 91, 0)");
  ctx.fillStyle = cardGlow;
  ctx.fillRect(center.x - 38 * scale, center.y - 53 * scale, 76 * scale, 72 * scale);
  ctx.fillStyle = "#f4e3b9";
  ctx.fillRect(center.x - 12 * scale, center.y - 23 * scale, 24 * scale, 13 * scale);
  ctx.fillStyle = "#a7513e";
  ctx.fillRect(center.x - 9 * scale, center.y - 20 * scale, 18 * scale, 2 * scale);
  ctx.fillStyle = "#70422f";
  ctx.font = `bold ${Math.max(5, 5 * scale)}px monospace`;
  ctx.fillText("お題・2択", center.x, center.y - 13 * scale);
  ctx.textAlign = "left";
}

function drawAvatar(ctx: CanvasRenderingContext2D, avatar: RoomAvatar, tables: CafeTable[]): void {
  const sittingTable = avatar.sittingTableId ? tables.find((table) => table.id === avatar.sittingTableId) : undefined;
  const logical = sittingTable ? { x: sittingTable.x, y: sittingTable.y + 8 } : avatar;
  const point = roomToCanvas(logical, 1000, 620);
  const depth = logical.y / 100;
  const unit = .8 + depth * .3;
  ctx.fillStyle = "rgba(42, 22, 20, .38)";
  ctx.fillRect(point.x - 12 * unit, point.y + 2 * unit, 25 * unit, 5 * unit);

  if (sittingTable) {
    ctx.fillStyle = "#49332a";
    ctx.fillRect(point.x - 12 * unit, point.y - 5 * unit, 25 * unit, 6 * unit);
    ctx.fillStyle = avatar.avatarColor;
    ctx.fillRect(point.x - 9 * unit, point.y - 18 * unit, 18 * unit, 13 * unit);
    ctx.fillStyle = "#f1c79f";
    ctx.fillRect(point.x + 3 * unit, point.y - 24 * unit, 11 * unit, 11 * unit);
    ctx.fillStyle = "#5c382c";
    ctx.fillRect(point.x + 5 * unit, point.y - 27 * unit, 9 * unit, 4 * unit);
    ctx.fillStyle = "#33302d";
    ctx.fillRect(point.x - 7 * unit, point.y - 4 * unit, 18 * unit, 5 * unit);
    ctx.fillStyle = "#f5d17d";
    ctx.fillRect(point.x + 5 * unit, point.y - 20 * unit, 3 * unit, 3 * unit);
  } else {
    ctx.fillStyle = "#4f352c";
    ctx.fillRect(point.x - 8 * unit, point.y - 24 * unit, 16 * unit, 16 * unit);
    ctx.fillStyle = "#efc49e";
    ctx.fillRect(point.x - 7 * unit, point.y - 26 * unit, 14 * unit, 13 * unit);
    ctx.fillStyle = "#58372c";
    ctx.fillRect(point.x - 8 * unit, point.y - 29 * unit, 16 * unit, 5 * unit);
    ctx.fillRect(point.x - 10 * unit, point.y - 25 * unit, 4 * unit, 8 * unit);
    ctx.fillStyle = "#302724";
    ctx.fillRect(point.x - 3 * unit, point.y - 20 * unit, 2 * unit, 2 * unit);
    ctx.fillRect(point.x + 3 * unit, point.y - 20 * unit, 2 * unit, 2 * unit);
    ctx.fillStyle = avatar.avatarColor;
    ctx.fillRect(point.x - 10 * unit, point.y - 12 * unit, 20 * unit, 13 * unit);
    ctx.fillStyle = "rgba(255, 228, 172, .65)";
    ctx.fillRect(point.x - 7 * unit, point.y - 11 * unit, 5 * unit, 2 * unit);
    ctx.fillStyle = "#e9c18a";
    ctx.fillRect(point.x - 12 * unit, point.y - 9 * unit, 3 * unit, 9 * unit);
    ctx.fillRect(point.x + 9 * unit, point.y - 9 * unit, 3 * unit, 9 * unit);
    ctx.fillStyle = "#4b352d";
    ctx.fillRect(point.x - 8 * unit, point.y + 1 * unit, 6 * unit, 7 * unit);
    ctx.fillRect(point.x + 2 * unit, point.y + 1 * unit, 6 * unit, 7 * unit);
    ctx.fillStyle = "#dfb76e";
    ctx.fillRect(point.x - 9 * unit, point.y + 7 * unit, 7 * unit, 3 * unit);
    ctx.fillRect(point.x + 2 * unit, point.y + 7 * unit, 7 * unit, 3 * unit);
  }

  ctx.fillStyle = "#fff0cf";
  ctx.font = `bold ${Math.max(9, 10 * unit)}px monospace`;
  ctx.textAlign = "center";
  ctx.fillText(avatar.nickname, point.x, point.y - (sittingTable ? 31 : 34) * unit);
  ctx.textAlign = "left";
}

export function drawCafeRoom(
  ctx: CanvasRenderingContext2D,
  tables: CafeTable[],
  boards: BoardPost[],
  user: User,
  position: RoomPoint,
  players: RoomAvatar[],
  sittingTableId: string | null
): void {
  ctx.imageSmoothingEnabled = false;
  drawRoomShell(ctx);
  const currentTopic = tables.find((table) => table.currentTopic)?.currentTopic || tables[0]?.poll.question || "音をならそう!";
  drawWallDecor(ctx, currentTopic, boards[0]);
  drawRecordCabinet(ctx);
  drawPlant(ctx, 854, 224, .78);
  drawDrumCorner(ctx);
  drawAmp(ctx);

  const avatars: RoomAvatar[] = [
    ...players,
    { nickname: user.nickname, avatarColor: user.avatarColor, ...position, sittingTableId }
  ];
  const depthLayers = [
    ...tables.map((table) => ({ depth: table.y, draw: () => drawTable(ctx, table) })),
    ...avatars.map((avatar) => ({
      depth: avatar.sittingTableId
        ? (tables.find((table) => table.id === avatar.sittingTableId)?.y ?? avatar.y) + 8
        : avatar.y,
      draw: () => drawAvatar(ctx, avatar, tables)
    }))
  ].sort((a, b) => a.depth - b.depth);
  depthLayers.forEach((layer) => layer.draw());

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

export function isBoardHit(point: RoomPoint): boolean {
  return point.x >= BOARD_HIT_AREA.left && point.x <= BOARD_HIT_AREA.right
    && point.y >= BOARD_HIT_AREA.top && point.y <= BOARD_HIT_AREA.bottom;
}
