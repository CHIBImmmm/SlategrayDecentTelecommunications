import { randomInt } from "node:crypto";
import type { SudokuCage } from "@workspace/db";

export type PuzzleKind = "classic" | "killer";
export type PuzzleDifficulty =
  | "easy"
  | "medium"
  | "hard"
  | "extreme"
  | "expert"
  | "master";

const TARGET_CLUES: Record<PuzzleDifficulty, number> = {
  easy: 46,
  medium: 40,
  hard: 34,
  extreme: 30,
  expert: 27,
  master: 24,
};

function shuffle<T>(values: T[]): T[] {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const swapIndex = randomInt(index + 1);
    [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
  }
  return result;
}

function shuffledGroups(): number[] {
  return shuffle([0, 1, 2]).flatMap((group) =>
    shuffle([0, 1, 2]).map((offset) => group * 3 + offset),
  );
}

function makeSolution(): number[] {
  const rowOrder = shuffledGroups();
  const columnOrder = shuffledGroups();
  const digits = shuffle([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  const pattern = (row: number, column: number) =>
    (row * 3 + Math.floor(row / 3) + column) % 9;
  return rowOrder.flatMap((row) =>
    columnOrder.map((column) => digits[pattern(row, column)]),
  );
}

function candidates(board: number[], index: number): number[] {
  const row = Math.floor(index / 9);
  const column = index % 9;
  const used = new Set<number>();

  for (let offset = 0; offset < 9; offset += 1) {
    used.add(board[row * 9 + offset]);
    used.add(board[offset * 9 + column]);
  }

  const boxRow = Math.floor(row / 3) * 3;
  const boxColumn = Math.floor(column / 3) * 3;
  for (let boxY = 0; boxY < 3; boxY += 1) {
    for (let boxX = 0; boxX < 3; boxX += 1) {
      used.add(board[(boxRow + boxY) * 9 + boxColumn + boxX]);
    }
  }

  return [1, 2, 3, 4, 5, 6, 7, 8, 9].filter((digit) => !used.has(digit));
}

function countSolutions(board: number[], limit = 2): number {
  let bestIndex = -1;
  let bestCandidates: number[] | null = null;

  for (let index = 0; index < 81; index += 1) {
    if (board[index] !== 0) continue;
    const available = candidates(board, index);
    if (available.length === 0) return 0;
    if (!bestCandidates || available.length < bestCandidates.length) {
      bestIndex = index;
      bestCandidates = available;
      if (available.length === 1) break;
    }
  }

  if (bestIndex === -1) return 1;

  let solutions = 0;
  for (const digit of bestCandidates ?? []) {
    board[bestIndex] = digit;
    solutions += countSolutions(board, limit - solutions);
    board[bestIndex] = 0;
    if (solutions >= limit) return solutions;
  }
  return solutions;
}

function makeUniquePuzzle(solution: number[], targetClues: number): number[] {
  let best = [...solution];

  // A fresh shuffled removal order avoids repeating the same local minimum.
  // The solver's early limit of two makes the uniqueness check inexpensive.
  for (let attempt = 0; attempt < 18; attempt += 1) {
    const candidateBoard = [...solution];
    const order = shuffle(Array.from({ length: 81 }, (_, index) => index));
    for (const index of order) {
      const oldValue = candidateBoard[index];
      candidateBoard[index] = 0;
      if (countSolutions(candidateBoard, 2) !== 1) {
        candidateBoard[index] = oldValue;
      }
      const clueCount = candidateBoard.reduce(
        (count, value) => count + Number(value !== 0),
        0,
      );
      if (clueCount <= targetClues) break;
    }

    const clueCount = candidateBoard.reduce(
      (count, value) => count + Number(value !== 0),
      0,
    );
    if (clueCount < best.reduce((count, value) => count + Number(value !== 0), 0)) {
      best = [...candidateBoard];
    }
    if (clueCount <= targetClues) return candidateBoard;
  }

  return best;
}

function generateCages(solution: number[]): SudokuCage[] {
  const remaining = new Set(Array.from({ length: 81 }, (_, index) => index));
  const cages: SudokuCage[] = [];

  while (remaining.size > 0) {
    const start = shuffle([...remaining])[0];
    const targetSize = randomInt(1, 5);
    const cells = [start];
    remaining.delete(start);
    const usedDigits = new Set([solution[start]]);

    while (cells.length < targetSize) {
      const frontier = new Set<number>();
      for (const cell of cells) {
        const row = Math.floor(cell / 9);
        const column = cell % 9;
        if (row > 0) frontier.add(cell - 9);
        if (row < 8) frontier.add(cell + 9);
        if (column > 0) frontier.add(cell - 1);
        if (column < 8) frontier.add(cell + 1);
      }

      const options = shuffle([...frontier]).filter(
        (cell) =>
          remaining.has(cell) && !usedDigits.has(solution[cell]),
      );
      if (options.length === 0) break;
      const next = options[0];
      cells.push(next);
      remaining.delete(next);
      usedDigits.add(solution[next]);
    }

    cages.push({
      sum: cells.reduce((total, cell) => total + solution[cell], 0),
      cells,
    });
  }

  return cages;
}

export function generatePuzzle(kind: PuzzleKind, difficulty: PuzzleDifficulty): {
  board: string;
  solution: string;
  cages: SudokuCage[];
} {
  const solution = makeSolution();
  const board = makeUniquePuzzle(solution, TARGET_CLUES[difficulty]);
  return {
    board: board.join(""),
    solution: solution.join(""),
    cages: kind === "killer" ? generateCages(solution) : [],
  };
}

export function getBoardStats(board: string, solution: string) {
  const filled = [...board].filter((value) => value !== "0").length;
  const wrongIndices: number[] = [];
  let correctCells = 0;

  for (let index = 0; index < board.length; index += 1) {
    if (board[index] === "0") continue;
    if (board[index] === solution[index]) correctCells += 1;
    else wrongIndices.push(index);
  }

  return {
    filled,
    correctCells,
    mistakes: wrongIndices.length,
    wrongIndices,
    completed: board === solution,
  };
}

export function hasValidGivens(board: string, puzzle: string): boolean {
  return [...puzzle].every(
    (value, index) => value === "0" || board[index] === value,
  );
}

export function emptyBoard(): string {
  return "0".repeat(81);
}

export function visiblePuzzle(
  puzzle: {
    id: string;
    kind: string;
    difficulty: string;
    board: string;
    cages: SudokuCage[];
    createdAt: Date;
  },
) {
  return {
    id: puzzle.id,
    kind: puzzle.kind,
    difficulty: puzzle.difficulty,
    board: puzzle.board,
    cages: puzzle.cages,
    createdAt: puzzle.createdAt.toISOString(),
  };
}
