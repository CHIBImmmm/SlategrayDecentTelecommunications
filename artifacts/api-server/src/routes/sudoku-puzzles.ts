import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { Router, type IRouter } from "express";
import {
  CheckSudokuBoardBody,
  CheckSudokuBoardParams,
  CheckSudokuBoardResponse,
  CreateSudokuPuzzleBody,
  CreateSudokuPuzzleResponse,
  GetSudokuHintBody,
  GetSudokuHintParams,
  GetSudokuHintResponse,
} from "@workspace/api-zod";
import { db, sudokuPuzzlesTable } from "@workspace/db";
import {
  generatePuzzle,
  getBoardStats,
  hasValidGivens,
  visiblePuzzle,
  type PuzzleDifficulty,
  type PuzzleKind,
} from "../lib/sudoku";

const router: IRouter = Router();

router.post("/sudoku/puzzles", async (req, res): Promise<void> => {
  const input = CreateSudokuPuzzleBody.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: input.error.message });
    return;
  }

  const generated = generatePuzzle(
    input.data.kind as PuzzleKind,
    input.data.difficulty as PuzzleDifficulty,
  );
  const [puzzle] = await db
    .insert(sudokuPuzzlesTable)
    .values({
      id: randomUUID(),
      kind: input.data.kind,
      difficulty: input.data.difficulty,
      board: generated.board,
      solution: generated.solution,
      cages: generated.cages,
    })
    .returning();

  res.status(201).json(
    CreateSudokuPuzzleResponse.parse(visiblePuzzle(puzzle)),
  );
});

router.post(
  "/sudoku/puzzles/:puzzleId/hint",
  async (req, res): Promise<void> => {
    const params = GetSudokuHintParams.safeParse(req.params);
    const input = GetSudokuHintBody.safeParse(req.body);
    if (!params.success || !input.success) {
      res.status(400).json({
        error:
          (!input.success ? input.error?.message : params.error?.message) ??
          "Dữ liệu không hợp lệ.",
      });
      return;
    }

    const [puzzle] = await db
      .select()
      .from(sudokuPuzzlesTable)
      .where(eq(sudokuPuzzlesTable.id, params.data.puzzleId))
      .limit(1);
    if (!puzzle) {
      res.status(404).json({ error: "Không tìm thấy đề Sudoku." });
      return;
    }
    if (!hasValidGivens(input.data.board, puzzle.board)) {
      res.status(400).json({ error: "Không thể thay đổi các ô đề bài đã cho." });
      return;
    }

    const index = [...puzzle.board].findIndex(
      (value, cell) => value === "0" && input.data.board[cell] === "0",
    );
    if (index === -1) {
      res.status(409).json({ error: "Không còn ô trống để gợi ý." });
      return;
    }

    res.json(
      GetSudokuHintResponse.parse({
        index,
        value: Number(puzzle.solution[index]),
        message: "Gợi ý được xác minh từ máy chủ.",
      }),
    );
  },
);

router.post(
  "/sudoku/puzzles/:puzzleId/check",
  async (req, res): Promise<void> => {
    const params = CheckSudokuBoardParams.safeParse(req.params);
    const input = CheckSudokuBoardBody.safeParse(req.body);
    if (!params.success || !input.success) {
      res.status(400).json({
        error:
          (!input.success ? input.error?.message : params.error?.message) ??
          "Dữ liệu không hợp lệ.",
      });
      return;
    }

    const [puzzle] = await db
      .select()
      .from(sudokuPuzzlesTable)
      .where(eq(sudokuPuzzlesTable.id, params.data.puzzleId))
      .limit(1);
    if (!puzzle) {
      res.status(404).json({ error: "Không tìm thấy đề Sudoku." });
      return;
    }
    if (!hasValidGivens(input.data.board, puzzle.board)) {
      res.status(400).json({ error: "Không thể thay đổi các ô đề bài đã cho." });
      return;
    }

    const stats = getBoardStats(input.data.board, puzzle.solution);
    res.json(
      CheckSudokuBoardResponse.parse({
        solved: stats.completed,
        correctCells: stats.correctCells,
        mistakes: stats.mistakes,
        wrongIndices: stats.wrongIndices,
      }),
    );
  },
);

export default router;
