import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

export type SudokuCage = {
  sum: number;
  cells: number[];
};

export const sudokuPuzzlesTable = pgTable("sudoku_puzzles", {
  id: uuid("id").defaultRandom().primaryKey(),
  kind: varchar("kind", { length: 16 }).notNull(),
  difficulty: varchar("difficulty", { length: 16 }).notNull(),
  board: varchar("board", { length: 81 }).notNull(),
  solution: varchar("solution", { length: 81 }).notNull(),
  cages: jsonb("cages").$type<SudokuCage[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export const sudokuRoomsTable = pgTable(
  "sudoku_rooms",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: varchar("code", { length: 6 }).notNull(),
    phase: varchar("phase", { length: 16 }).notNull().default("waiting"),
    hostPlayerId: uuid("host_player_id").notNull(),
    kind: varchar("kind", { length: 16 }).notNull(),
    difficulty: varchar("difficulty", { length: 16 }).notNull(),
    maxPlayers: integer("max_players").notNull(),
    puzzleId: uuid("puzzle_id").references(() => sudokuPuzzlesTable.id, {
      onDelete: "set null",
    }),
    startsAt: timestamp("starts_at", { withTimezone: true }),
    winnerId: uuid("winner_id"),
    round: integer("round").notNull().default(1),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    codeUnique: uniqueIndex("sudoku_rooms_code_unique").on(table.code),
    phaseIndex: index("sudoku_rooms_phase_idx").on(table.phase),
  }),
);

export const sudokuRoomPlayersTable = pgTable(
  "sudoku_room_players",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    roomId: uuid("room_id")
      .notNull()
      .references(() => sudokuRoomsTable.id, { onDelete: "cascade" }),
    nickname: varchar("nickname", { length: 24 }).notNull(),
    tokenHash: varchar("token_hash", { length: 64 }).notNull(),
    isHost: boolean("is_host").notNull().default(false),
    board: varchar("board", { length: 81 })
      .notNull()
      .default("000000000000000000000000000000000000000000000000000000000000000000000000000000000"),
    filled: integer("filled").notNull().default(0),
    correctCells: integer("correct_cells").notNull().default(0),
    mistakes: integer("mistakes").notNull().default(0),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    elapsedMs: integer("elapsed_ms"),
    joinedAt: timestamp("joined_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => ({
    roomIndex: index("sudoku_room_players_room_idx").on(table.roomId),
    tokenHashUnique: uniqueIndex("sudoku_room_players_token_hash_unique").on(
      table.tokenHash,
    ),
  }),
);

export type SudokuPuzzle = typeof sudokuPuzzlesTable.$inferSelect;
export type SudokuRoom = typeof sudokuRoomsTable.$inferSelect;
export type SudokuRoomPlayer = typeof sudokuRoomPlayersTable.$inferSelect;
