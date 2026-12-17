import { createHash, randomBytes, randomUUID, randomInt } from "node:crypto";
import { and, asc, eq, lte } from "drizzle-orm";
import {
  Router,
  type IRouter,
  type Request,
  type Response,
} from "express";
import {
  CreateSudokuRoomBody,
  CreateSudokuRoomResponse,
  GetSudokuRoomParams,
  GetSudokuRoomResponse as GetSudokuRoomResponseSchema,
  JoinSudokuRoomBody,
  JoinSudokuRoomResponse,
  ReplaySudokuRoomParams,
  ReplaySudokuRoomResponse,
  type ProgressResult,
  type RoomSnapshot,
  StartSudokuRoomParams,
  StartSudokuRoomResponse,
  UpdateSudokuProgressBody,
  UpdateSudokuProgressParams,
  UpdateSudokuProgressResponse,
  UpdateSudokuRoomBody,
  UpdateSudokuRoomParams,
  UpdateSudokuRoomResponse,
} from "@workspace/api-zod";
import {
  db,
  sudokuPuzzlesTable,
  sudokuRoomPlayersTable,
  sudokuRoomsTable,
  type SudokuRoom,
  type SudokuRoomPlayer,
} from "@workspace/db";
import {
  emptyBoard,
  generatePuzzle,
  getBoardStats,
  hasValidGivens,
  visiblePuzzle,
  type PuzzleDifficulty,
  type PuzzleKind,
} from "../lib/sudoku";

const router: IRouter = Router();
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const PRESENCE_TTL_MS = 15_000;
const COUNTDOWN_MS = 5_000;

function getBearerToken(req: Request): string | null {
  const authorization = req.get("authorization");
  const match = authorization?.match(/^Bearer\s+(.+)$/i);
  return match?.[1] ?? null;
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function makeToken(): string {
  return randomBytes(32).toString("base64url");
}

function makeRoomCode(): string {
  return Array.from(
    { length: 6 },
    () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)],
  ).join("");
}

async function getContext(code: string, token: string) {
  const [room] = await db
    .select()
    .from(sudokuRoomsTable)
    .where(eq(sudokuRoomsTable.code, code))
    .limit(1);
  if (!room) return { room: null, player: null };

  const [player] = await db
    .select()
    .from(sudokuRoomPlayersTable)
    .where(
      and(
        eq(sudokuRoomPlayersTable.roomId, room.id),
        eq(sudokuRoomPlayersTable.tokenHash, hashToken(token)),
      ),
    )
    .limit(1);
  return { room, player: player ?? null };
}

async function updateCountdown(room: SudokuRoom): Promise<SudokuRoom> {
  const now = new Date();
  if (
    room.phase !== "countdown" ||
    !room.startsAt ||
    room.startsAt.getTime() > now.getTime()
  ) {
    return room;
  }

  const [updated] = await db
    .update(sudokuRoomsTable)
    .set({ phase: "playing", updatedAt: now })
    .where(
      and(
        eq(sudokuRoomsTable.id, room.id),
        eq(sudokuRoomsTable.phase, "countdown"),
        lte(sudokuRoomsTable.startsAt, now),
      ),
    )
    .returning();
  return updated ?? { ...room, phase: "playing" };
}

async function makeSnapshot(
  code: string,
  playerId: string,
): Promise<RoomSnapshot | null> {
  let [room] = await db
    .select()
    .from(sudokuRoomsTable)
    .where(eq(sudokuRoomsTable.code, code))
    .limit(1);
  if (!room) return null;

  room = await updateCountdown(room);
  const now = new Date();
  const [viewer] = await db
    .select()
    .from(sudokuRoomPlayersTable)
    .where(
      and(
        eq(sudokuRoomPlayersTable.roomId, room.id),
        eq(sudokuRoomPlayersTable.id, playerId),
      ),
    )
    .limit(1);
  if (!viewer) return null;

  const players = await db
    .select()
    .from(sudokuRoomPlayersTable)
    .where(eq(sudokuRoomPlayersTable.roomId, room.id))
    .orderBy(asc(sudokuRoomPlayersTable.joinedAt));
  const [puzzleRow] = room.puzzleId
    ? await db
        .select()
        .from(sudokuPuzzlesTable)
        .where(eq(sudokuPuzzlesTable.id, room.puzzleId))
        .limit(1)
    : [];

  const leaderboard = players
    .filter((player) => player.completedAt && player.elapsedMs !== null)
    .sort(
      (left, right) =>
        (left.elapsedMs ?? Number.MAX_SAFE_INTEGER) -
        (right.elapsedMs ?? Number.MAX_SAFE_INTEGER),
    )
    .map((player, index) => ({
      place: index + 1,
      playerId: player.id,
      nickname: player.nickname,
      elapsedMs: player.elapsedMs ?? 0,
    }));

  return GetSudokuRoomResponseSchema.parse({
    id: room.id,
    code: room.code,
    phase: room.phase,
    hostPlayerId: room.hostPlayerId,
    kind: room.kind,
    difficulty: room.difficulty,
    maxPlayers: room.maxPlayers,
    startsAt: room.startsAt?.toISOString() ?? null,
    serverNow: now.toISOString(),
    puzzle: puzzleRow ? visiblePuzzle(puzzleRow) : null,
    players: players.map((player) => ({
      id: player.id,
      nickname: player.nickname,
      isHost: player.isHost,
      online: now.getTime() - player.lastSeenAt.getTime() < PRESENCE_TTL_MS,
      filled: player.filled,
      correctCells: player.correctCells,
      completedAt: player.completedAt?.toISOString() ?? null,
      elapsedMs: player.elapsedMs,
      joinedAt: player.joinedAt.toISOString(),
    })),
    leaderboard,
    myPlayerId: viewer.id,
    myBoard: viewer.board,
    winnerId: room.winnerId,
    round: room.round,
  });
}

function parseCode(req: Request, schema: typeof GetSudokuRoomParams) {
  return schema.safeParse(req.params);
}

function sendAuthError(res: Response): void {
  res.status(401).json({ error: "Mã phiên không hợp lệ. Hãy tham gia lại phòng." });
}

function sendNotFound(res: Response): void {
  res.status(404).json({ error: "Không tìm thấy phòng Sudoku." });
}

async function requireRoomPlayer(
  req: Request,
  res: Response,
  code: string,
): Promise<{ room: SudokuRoom; player: SudokuRoomPlayer } | null> {
  const token = getBearerToken(req);
  if (!token) {
    sendAuthError(res);
    return null;
  }
  const context = await getContext(code, token);
  if (!context.room) {
    sendNotFound(res);
    return null;
  }
  if (!context.player) {
    sendAuthError(res);
    return null;
  }
  await db
    .update(sudokuRoomPlayersTable)
    .set({ lastSeenAt: new Date() })
    .where(eq(sudokuRoomPlayersTable.id, context.player.id));
  return { room: context.room, player: context.player };
}

async function createPuzzleRow(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  kind: string,
  difficulty: string,
) {
  const generated = generatePuzzle(
    kind as PuzzleKind,
    difficulty as PuzzleDifficulty,
  );
  const [puzzle] = await tx
    .insert(sudokuPuzzlesTable)
    .values({
      id: randomUUID(),
      kind,
      difficulty,
      board: generated.board,
      solution: generated.solution,
      cages: generated.cages,
    })
    .returning();
  return puzzle;
}

router.post("/sudoku/rooms", async (req, res): Promise<void> => {
  const input = CreateSudokuRoomBody.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: input.error.message });
    return;
  }

  const nickname = input.data.nickname.trim();
  if (!nickname) {
    res.status(400).json({ error: "Hãy nhập biệt danh." });
    return;
  }

  const playerToken = makeToken();
  const playerId = randomUUID();
  const roomId = randomUUID();
  const now = new Date();
  let code = makeRoomCode();

  await db.transaction(async (tx) => {
    for (let attempt = 0; attempt < 8; attempt += 1) {
      code = makeRoomCode();
      const [existing] = await tx
        .select({ id: sudokuRoomsTable.id })
        .from(sudokuRoomsTable)
        .where(eq(sudokuRoomsTable.code, code))
        .limit(1);
      if (!existing) break;
    }

    await tx.insert(sudokuRoomsTable).values({
      id: roomId,
      code,
      phase: "waiting",
      hostPlayerId: playerId,
      kind: input.data.kind,
      difficulty: input.data.difficulty,
      maxPlayers: input.data.maxPlayers,
      createdAt: now,
      updatedAt: now,
    });
    await tx.insert(sudokuRoomPlayersTable).values({
      id: playerId,
      roomId,
      nickname,
      tokenHash: hashToken(playerToken),
      isHost: true,
      board: emptyBoard(),
      joinedAt: now,
      lastSeenAt: now,
    });
  });

  const room = await makeSnapshot(code, playerId);
  if (!room) {
    res.status(500).json({ error: "Không thể tạo phòng." });
    return;
  }
  res.status(201).json(
    CreateSudokuRoomResponse.parse({ playerToken, room }),
  );
});

router.post("/sudoku/rooms/join", async (req, res): Promise<void> => {
  const input = JoinSudokuRoomBody.safeParse(req.body);
  if (!input.success) {
    res.status(400).json({ error: input.error.message });
    return;
  }
  const code = input.data.code.toUpperCase();
  const nickname = input.data.nickname.trim();
  if (!nickname) {
    res.status(400).json({ error: "Hãy nhập biệt danh." });
    return;
  }

  const playerToken = makeToken();
  const playerId = randomUUID();
  const now = new Date();
  let failure: "missing" | "closed" | "full" | null = null;

  await db.transaction(async (tx) => {
    const [room] = await tx
      .select()
      .from(sudokuRoomsTable)
      .where(eq(sudokuRoomsTable.code, code))
      .for("update")
      .limit(1);
    if (!room) {
      failure = "missing";
      return;
    }
    if (room.phase !== "waiting") {
      failure = "closed";
      return;
    }
    const players = await tx
      .select({ id: sudokuRoomPlayersTable.id })
      .from(sudokuRoomPlayersTable)
      .where(eq(sudokuRoomPlayersTable.roomId, room.id));
    if (players.length >= room.maxPlayers) {
      failure = "full";
      return;
    }
    await tx.insert(sudokuRoomPlayersTable).values({
      id: playerId,
      roomId: room.id,
      nickname,
      tokenHash: hashToken(playerToken),
      isHost: false,
      board: emptyBoard(),
      joinedAt: now,
      lastSeenAt: now,
    });
  });

  if (failure) {
    res.status(404).json({
      error:
        failure === "missing"
          ? "Không tìm thấy phòng này."
          : failure === "full"
            ? "Phòng đã đủ người chơi."
            : "Phòng đã bắt đầu, không thể tham gia thêm.",
    });
    return;
  }

  const room = await makeSnapshot(code, playerId);
  if (!room) {
    res.status(404).json({ error: "Không tìm thấy phòng Sudoku." });
    return;
  }
  res.json(JoinSudokuRoomResponse.parse({ playerToken, room }));
});

router.get("/sudoku/rooms/:code", async (req, res): Promise<void> => {
  const params = parseCode(req, GetSudokuRoomParams);
  if (!params.success) {
    res.status(400).json({ error: params.error.message });
    return;
  }
  const context = await requireRoomPlayer(req, res, params.data.code);
  if (!context) return;
  const room = await makeSnapshot(params.data.code, context.player.id);
  if (!room) {
    sendNotFound(res);
    return;
  }
  res.json(GetSudokuRoomResponseSchema.parse(room));
});

router.patch("/sudoku/rooms/:code", async (req, res): Promise<void> => {
  const params = UpdateSudokuRoomParams.safeParse(req.params);
  const input = UpdateSudokuRoomBody.safeParse(req.body);
  if (!params.success || !input.success) {
    res.status(400).json({
      error:
        (!input.success ? input.error?.message : params.error?.message) ??
        "Dữ liệu không hợp lệ.",
    });
    return;
  }
  const context = await requireRoomPlayer(req, res, params.data.code);
  if (!context) return;
  if (!context.player.isHost) {
    res.status(403).json({ error: "Chỉ chủ phòng mới có thể đổi cấu hình." });
    return;
  }
  if (context.room.phase !== "waiting") {
    res.status(409).json({ error: "Chỉ đổi được cấu hình khi đang chờ." });
    return;
  }

  await db
    .update(sudokuRoomsTable)
    .set({
      kind: input.data.kind,
      difficulty: input.data.difficulty,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(sudokuRoomsTable.id, context.room.id),
        eq(sudokuRoomsTable.phase, "waiting"),
      ),
    );
  const room = await makeSnapshot(params.data.code, context.player.id);
  if (!room) {
    sendNotFound(res);
    return;
  }
  res.json(UpdateSudokuRoomResponse.parse(room));
});

router.post(
  "/sudoku/rooms/:code/start",
  async (req, res): Promise<void> => {
    const params = StartSudokuRoomParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const context = await requireRoomPlayer(req, res, params.data.code);
    if (!context) return;
    if (!context.player.isHost) {
      res.status(403).json({ error: "Chỉ chủ phòng mới có thể bắt đầu." });
      return;
    }
    const currentPlayers = await db
      .select({ id: sudokuRoomPlayersTable.id })
      .from(sudokuRoomPlayersTable)
      .where(eq(sudokuRoomPlayersTable.roomId, context.room.id));
    if (context.room.phase !== "waiting" || currentPlayers.length < 2) {
      res.status(409).json({ error: "Cần ít nhất hai người trong phòng chờ." });
      return;
    }

    await db.transaction(async (tx) => {
      const [lockedRoom] = await tx
        .select()
        .from(sudokuRoomsTable)
        .where(eq(sudokuRoomsTable.id, context.room.id))
        .for("update")
        .limit(1);
      if (!lockedRoom || lockedRoom.phase !== "waiting") return;
      const players = await tx
        .select({ id: sudokuRoomPlayersTable.id })
        .from(sudokuRoomPlayersTable)
        .where(eq(sudokuRoomPlayersTable.roomId, lockedRoom.id));
      if (players.length < 2) return;

      const puzzle = await createPuzzleRow(
        tx,
        lockedRoom.kind,
        lockedRoom.difficulty,
      );
      const startsAt = new Date(Date.now() + COUNTDOWN_MS);
      await tx
        .update(sudokuRoomsTable)
        .set({
          phase: "countdown",
          puzzleId: puzzle.id,
          startsAt,
          winnerId: null,
          updatedAt: new Date(),
        })
        .where(eq(sudokuRoomsTable.id, lockedRoom.id));
      await tx
        .update(sudokuRoomPlayersTable)
        .set({
          board: puzzle.board,
          filled: [...puzzle.board].filter((cell) => cell !== "0").length,
          correctCells: [...puzzle.board].filter((cell) => cell !== "0").length,
          mistakes: 0,
          completedAt: null,
          elapsedMs: null,
        })
        .where(eq(sudokuRoomPlayersTable.roomId, lockedRoom.id));
    });

    const room = await makeSnapshot(params.data.code, context.player.id);
    if (!room) {
      sendNotFound(res);
      return;
    }
    res.json(StartSudokuRoomResponse.parse(room));
  },
);

router.put(
  "/sudoku/rooms/:code/progress",
  async (req, res): Promise<void> => {
    const params = UpdateSudokuProgressParams.safeParse(req.params);
    const input = UpdateSudokuProgressBody.safeParse(req.body);
    if (!params.success || !input.success) {
      res.status(400).json({
        error:
          (!input.success ? input.error?.message : params.error?.message) ??
          "Dữ liệu không hợp lệ.",
      });
      return;
    }
    const context = await requireRoomPlayer(req, res, params.data.code);
    if (!context) return;

    const [initialPuzzle] = context.room.puzzleId
      ? await db
          .select()
          .from(sudokuPuzzlesTable)
          .where(eq(sudokuPuzzlesTable.id, context.room.puzzleId))
          .limit(1)
      : [];
    if (!initialPuzzle) {
      res.status(409).json({ error: "Phòng chưa có đề đang chơi." });
      return;
    }
    if (!hasValidGivens(input.data.board, initialPuzzle.board)) {
      res.status(400).json({ error: "Không thể sửa các số đề bài đã cho." });
      return;
    }

    const now = new Date();
    let result: ProgressResult | null = null;
    let failure = false;
    await db.transaction(async (tx) => {
      const [room] = await tx
        .select()
        .from(sudokuRoomsTable)
        .where(eq(sudokuRoomsTable.id, context.room.id))
        .for("update")
        .limit(1);
      if (!room || room.phase === "finished") {
        failure = true;
        return;
      }
      if (
        room.phase === "countdown" &&
        room.startsAt &&
        room.startsAt.getTime() <= now.getTime()
      ) {
        await tx
          .update(sudokuRoomsTable)
          .set({ phase: "playing", updatedAt: now })
          .where(eq(sudokuRoomsTable.id, room.id));
        room.phase = "playing";
      }
      if (
        room.phase !== "playing" ||
        !room.startsAt ||
        room.startsAt.getTime() > now.getTime()
      ) {
        failure = true;
        return;
      }

      const [currentPlayer] = await tx
        .select()
        .from(sudokuRoomPlayersTable)
        .where(
          and(
            eq(sudokuRoomPlayersTable.id, context.player.id),
            eq(sudokuRoomPlayersTable.roomId, room.id),
          ),
        )
        .for("update")
        .limit(1);
      if (!currentPlayer || currentPlayer.completedAt) {
        failure = true;
        return;
      }

      const [puzzle] = await tx
        .select()
        .from(sudokuPuzzlesTable)
        .where(eq(sudokuPuzzlesTable.id, room.puzzleId ?? ""))
        .limit(1);
      if (!puzzle) {
        failure = true;
        return;
      }
      const stats = getBoardStats(input.data.board, puzzle.solution);
      const elapsedMs = stats.completed
        ? Math.max(0, now.getTime() - room.startsAt.getTime())
        : null;
      const [player] = await tx
        .update(sudokuRoomPlayersTable)
        .set({
          board: input.data.board,
          filled: stats.filled,
          correctCells: stats.correctCells,
          mistakes: stats.mistakes,
          completedAt: stats.completed ? now : null,
          elapsedMs,
          lastSeenAt: now,
        })
        .where(
          and(
            eq(sudokuRoomPlayersTable.id, context.player.id),
            eq(sudokuRoomPlayersTable.roomId, room.id),
          ),
        )
        .returning();
      if (!player) {
        failure = true;
        return;
      }
      if (stats.completed && room.phase === "playing") {
        const completedPlayers = await tx
          .select({ completedAt: sudokuRoomPlayersTable.completedAt })
          .from(sudokuRoomPlayersTable)
          .where(eq(sudokuRoomPlayersTable.roomId, room.id));
        const allPlayersFinished = completedPlayers.every(
          (entry) => entry.completedAt !== null,
        );
        await tx
          .update(sudokuRoomsTable)
          .set({
            phase: allPlayersFinished ? "finished" : "playing",
            winnerId: room.winnerId ?? player.id,
            updatedAt: now,
          })
          .where(eq(sudokuRoomsTable.id, room.id));
      }
      result = UpdateSudokuProgressResponse.parse({
        filled: stats.filled,
        correctCells: stats.correctCells,
        mistakes: stats.mistakes,
        wrongIndices: stats.wrongIndices,
        completed: stats.completed,
        elapsedMs,
      });
    });

    if (failure || !result) {
      res.status(409).json({ error: "Ván đấu không còn nhận tiến độ." });
      return;
    }
    res.json(result);
  },
);

router.post(
  "/sudoku/rooms/:code/replay",
  async (req, res): Promise<void> => {
    const params = ReplaySudokuRoomParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: params.error.message });
      return;
    }
    const context = await requireRoomPlayer(req, res, params.data.code);
    if (!context) return;
    if (!context.player.isHost) {
      res.status(403).json({ error: "Chỉ chủ phòng mới có thể chơi lại." });
      return;
    }
    if (context.room.phase !== "finished") {
      res.status(409).json({ error: "Hãy kết thúc ván hiện tại trước." });
      return;
    }

    await db.transaction(async (tx) => {
      const [room] = await tx
        .select()
        .from(sudokuRoomsTable)
        .where(eq(sudokuRoomsTable.id, context.room.id))
        .for("update")
        .limit(1);
      if (!room || room.phase !== "finished") return;
      const puzzle = await createPuzzleRow(tx, room.kind, room.difficulty);
      const startsAt = new Date(Date.now() + COUNTDOWN_MS);
      await tx
        .update(sudokuRoomsTable)
        .set({
          phase: "countdown",
          puzzleId: puzzle.id,
          startsAt,
          winnerId: null,
          round: room.round + 1,
          updatedAt: new Date(),
        })
        .where(eq(sudokuRoomsTable.id, room.id));
      await tx
        .update(sudokuRoomPlayersTable)
        .set({
          board: puzzle.board,
          filled: [...puzzle.board].filter((cell) => cell !== "0").length,
          correctCells: [...puzzle.board].filter((cell) => cell !== "0").length,
          mistakes: 0,
          completedAt: null,
          elapsedMs: null,
        })
        .where(eq(sudokuRoomPlayersTable.roomId, room.id));
    });

    const room = await makeSnapshot(params.data.code, context.player.id);
    if (!room) {
      sendNotFound(res);
      return;
    }
    res.json(ReplaySudokuRoomResponse.parse(room));
  },
);

export default router;
