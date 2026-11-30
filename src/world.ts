/**
 * The Long Room as plain data (metres), shared by the 3D page, the feature code and the simulator.
 *
 * A simplified low-poly stand-in for the Old Library's Long Room at Trinity College Dublin:
 * a 64 m hall, a central aisle, and bookcase stacks running from each side wall towards the aisle,
 * which form alcoves (bays). x runs along the hall from the entrance (x = 0, west) to the far end;
 * z runs across it (z = 0 is the centre line; +z is on the right when facing the far end).
 */

export interface Box {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  h: number;
  kind: "stack" | "pedestal" | "case" | "wall";
}

export interface Clue {
  id: number;
  title: string;
  /** Where the clue marker stands. */
  x: number;
  z: number;
  /** Where the clue is in the story thread (1 = first). */
  story: number;
  text: string;
  /** Points to the next clue in the story thread. */
  next: string;
  kind: "plaque" | "bust" | "case";
}

export const HALL = { x0: 0, x1: 64, z0: -6, z1: 6, h: 14 };
export const AISLE = 2.4; // |z| < AISLE is the central aisle
export const START = { x: 1.5, z: 0, yaw: 0 }; // yaw 0 = looking down +x
export const REACH = 3.5; // a clue can be opened from this distance

/** Bookcase stacks: from each side wall to |z| = 3, every 4 m, 0.6 m thick. */
const stacks: Box[] = [];
for (let x = 4; x <= 60; x += 4) {
  for (const s of [-1, 1]) {
    stacks.push({ x0: x - 0.3, x1: x + 0.3, z0: s < 0 ? -6 : 3, z1: s < 0 ? -3 : 6, h: 7.5, kind: "stack" });
  }
}

export const CLUES: Clue[] = [
  {
    id: 1, title: "A library from 1712", x: 2.6, z: -1.6, story: 1, kind: "plaque",
    text: "The Old Library was built between 1712 and 1732 to a design by Thomas Burgh. It is the oldest library building at Trinity College, and also the home of the Book of Kells, shown in a separate space nearby.",
    next: "The shelves ahead look emptier than you might expect. Find out why under the globe in the middle of the hall.",
  },
  {
    id: 2, title: "Where the books went", x: 31.5, z: 1.4, story: 2, kind: "plaque",
    text: "The library is in the middle of a major redevelopment. Most books have been moved to storage for conservation, so many shelves stand nearly empty. A large illuminated artwork of the Earth, Luke Jerram's Gaia, has hung in the room during this period.",
    next: "How many books did these shelves hold? Look in one of the first bays on your right.",
  },
  {
    id: 3, title: "200,000 old books", x: 9.6, z: 4.6, story: 3, kind: "plaque",
    text: "The Long Room traditionally holds around 200,000 of Trinity's oldest books, on tall oak bookcases along both sides of a hall about 65 metres long.",
    next: "Look up at the curved ceiling. The story of how it got there is in a bay on the left, past the first bust.",
  },
  {
    id: 4, title: "The 1860 roof", x: 21.6, z: -4.6, story: 4, kind: "plaque",
    text: "The room first had a flat ceiling and one level of shelving. In 1860 the roof was raised to add the barrel-vaulted ceiling and an upper gallery, to make room for more books.",
    next: "Why more books? The answer is in a bay on the right, beyond the globe.",
  },
  {
    id: 5, title: "A copy of every book", x: 45.6, z: 4.6, story: 5, kind: "plaque",
    text: "The library had the right to receive a copy of every book published in Britain and Ireland, so the collection kept growing, which is why the room needed the 1860 gallery.",
    next: "Faces watch the readers. Find the bust where the collection of busts began, near the entrance on the left.",
  },
  {
    id: 6, title: "The first busts", x: 16, z: -2.75, story: 6, kind: "bust",
    text: "Marble busts line the room. The collection began in 1743 with 14 busts by the sculptor Peter Scheemakers.",
    next: "The most celebrated bust is of a famous writer. It stands on the right, past the globe.",
  },
  {
    id: 7, title: "Swift by Roubiliac", x: 36, z: 2.75, story: 7, kind: "bust",
    text: "The best known bust is of the writer Jonathan Swift, by the sculptor Roubiliac.",
    next: "For centuries every bust here was of a man. Find the newer ones, further along on the left.",
  },
  {
    id: 8, title: "Four women, 2023", x: 52, z: -2.75, story: 8, kind: "bust",
    text: "In 2023 four busts of women were added, the first in the room, including Mary Wollstonecraft and Augusta Gregory.",
    next: "A printed sheet from 1916 is kept in a case in a nearby bay on the left.",
  },
  {
    id: 9, title: "The 1916 Proclamation", x: 49.6, z: -4.6, story: 9, kind: "case",
    text: "The library holds a rare surviving copy of the 1916 Proclamation of the Irish Republic.",
    next: "The last treasure stands at the far end of the hall.",
  },
  {
    id: 10, title: "The Brian Boru harp", x: 61.5, z: 0, story: 10, kind: "case",
    text: "The Brian Boru harp is a 15th-century harp of oak and willow with brass strings. It is a national symbol of Ireland and appears on Irish coins.",
    next: "That is the end of the thread. Ask the guide anything, or press Finish when you are ready.",
  },
];

export const CLUE_BY_ID = new Map(CLUES.map((c) => [c.id, c]));

/** Pedestals under the busts and display cases, so they block walking. */
const props: Box[] = CLUES.filter((c) => c.kind !== "plaque").map((c) => ({
  x0: c.x - 0.35, x1: c.x + 0.35, z0: c.z - 0.35, z1: c.z + 0.35, h: c.kind === "bust" ? 1.2 : 1.0, kind: c.kind === "bust" ? "pedestal" : "case",
}));
/** Decorative busts at the other stack ends (no clue). */
const extraBusts: Box[] = [];
for (let x = 8; x <= 56; x += 8) {
  for (const s of [-1, 1]) {
    const cx = x, cz = s * 2.75;
    if (props.some((p) => Math.abs((p.x0 + p.x1) / 2 - cx) < 1.5 && Math.abs((p.z0 + p.z1) / 2 - cz) < 1)) continue;
    extraBusts.push({ x0: cx - 0.3, x1: cx + 0.3, z0: cz - 0.3, z1: cz + 0.3, h: 1.2, kind: "pedestal" });
  }
}

export const OBSTACLES: Box[] = [...stacks, ...props, ...extraBusts];

export const RADIUS = 0.3;

/** Is a circle of RADIUS at (x, z) free of walls and obstacles? */
export function free(x: number, z: number, r = RADIUS): boolean {
  if (x < HALL.x0 + r || x > HALL.x1 - r || z < HALL.z0 + r || z > HALL.z1 - r) return false;
  for (const b of OBSTACLES) if (x > b.x0 - r && x < b.x1 + r && z > b.z0 - r && z < b.z1 + r) return false;
  return true;
}

/** Move with wall sliding: try the full step, then each axis on its own. */
export function step(x: number, z: number, dx: number, dz: number): { x: number; z: number } {
  if (free(x + dx, z + dz)) return { x: x + dx, z: z + dz };
  if (free(x + dx, z)) return { x: x + dx, z };
  if (free(x, z + dz)) return { x, z: z + dz };
  return { x, z };
}

/** Coverage grid: 2 m cells whose centre is walkable. */
export const CELL = 2;
export const CELLS: { i: number; j: number; x: number; z: number }[] = [];
for (let i = 0; i < (HALL.x1 - HALL.x0) / CELL; i++) {
  for (let j = 0; j < (HALL.z1 - HALL.z0) / CELL; j++) {
    const x = HALL.x0 + (i + 0.5) * CELL, z = HALL.z0 + (j + 0.5) * CELL;
    if (free(x, z, 0.1)) CELLS.push({ i, j, x, z });
  }
}
export const cellKey = (x: number, z: number) => `${Math.floor((x - HALL.x0) / CELL)},${Math.floor((z - HALL.z0) / CELL)}`;
export const WALKABLE = new Set(CELLS.map((c) => `${c.i},${c.j}`));

/** Human-readable place, for the guide's context ("in the aisle near the middle of the hall"). */
export function describePlace(x: number, z: number): string {
  const part = x < 16 ? "near the entrance" : x < 40 ? "in the middle of the hall" : x < 56 ? "in the far half of the hall" : "at the far end";
  const where = Math.abs(z) < AISLE ? "in the central aisle" : z > 0 ? "in a bay on the right" : "in a bay on the left";
  return `${where} ${part}`;
}
