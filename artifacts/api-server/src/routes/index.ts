import { Router, type IRouter } from "express";
import healthRouter from "./health";
import sudokuPuzzlesRouter from "./sudoku-puzzles";
import sudokuRoomsRouter from "./sudoku-rooms";

const router: IRouter = Router();

router.use(healthRouter);
router.use(sudokuPuzzlesRouter);
router.use(sudokuRoomsRouter);

export default router;
