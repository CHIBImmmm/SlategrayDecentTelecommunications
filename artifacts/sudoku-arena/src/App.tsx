import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { Link, Route, Switch, useLocation, useParams, Router as WouterRouter } from 'wouter';
import { ArrowLeft, Check, Copy, Crown, Eraser, Lightbulb, Pause, Play, RotateCcw, Users, Wifi, WifiOff } from 'lucide-react';
import {
  getGetSudokuRoomQueryKey,
  setAuthTokenGetter,
  useCheckSudokuBoard,
  useCreateSudokuPuzzle,
  useCreateSudokuRoom,
  useGetSudokuHint,
  useGetSudokuRoom,
  useJoinSudokuRoom,
  useReplaySudokuRoom,
  useStartSudokuRoom,
  useUpdateSudokuProgress,
  useUpdateSudokuRoom,
} from '@workspace/api-client-react';
import type { Cage, RoomSnapshot, SudokuPuzzle } from '@workspace/api-client-react';
import { ErrorBoundary } from '@/components/error-boundary';
import { Toaster } from '@/components/ui/toaster';
import { TooltipProvider } from '@/components/ui/tooltip';
import NotFound from '@/pages/not-found';

const queryClient = new QueryClient();
const difficulties = ['easy', 'medium', 'hard', 'extreme', 'expert', 'master'] as const;
type Difficulty = typeof difficulties[number];
type Kind = 'classic' | 'killer';
const tokenKey = 'sudoku-arena-player-token';
const fmtTime = (ms: number) => `${String(Math.floor(ms / 60000)).padStart(2, '0')}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
const display = (value: string) => ({easy:'Dễ',medium:'Trung bình',hard:'Khó',extreme:'Cực khó',expert:'Chuyên gia',master:'Bậc thầy'} as Record<string,string>)[value] || value;

function Header() {
  return <header className="topbar">
    <Link href="/" className="brand" data-testid="link-home"><span className="brand-mark" aria-hidden="true">{Array.from({length:9},(_,i)=><i key={i}/>)}</span> Sudoku Arena</Link>
    <div className="eyebrow hidden sm:block">Đấu trí · Từng ô một</div>
    <div className="mono subtle" style={{fontSize:10}}>6 MỨC · 2 BIẾN THỂ</div>
  </header>;
}

interface BoardProps {
  board:string; givens:string; cages:Cage[]; kind:Kind; selected:number|null; setSelected:(i:number)=>void;
  notes:Record<number,number[]>; wrong:number[]; paused?:boolean; onInput:(n:number)=>void;
}
function SudokuBoard({board,givens,cages,kind,selected,setSelected,notes,wrong,paused,onInput}:BoardProps) {
  const cageAt = useMemo(() => {
    const map = new Map<number,Cage>();
    cages.forEach(c=>c.cells.forEach(i=>map.set(i,c)));
    return map;
  },[cages]);
  const current = selected === null ? '' : board[selected];
  const row = selected === null ? -1 : Math.floor(selected/9);
  const col = selected === null ? -1 : selected%9;
  return <div className="board-frame">
    <div className="sudoku-board" role="grid" aria-label="Bàn Sudoku">
      {Array.from({length:81},(_,i)=>{
        const value=board[i], isGiven=givens[i]!=='0', cage=cageAt.get(i);
        const sameCage=(neighbor:number)=>cage && cageAt.get(neighbor)===cage;
        const edges=cage ? {
          borderTop:i<9||!sameCage(i-9)?'1px dashed #b49142':undefined,
          borderRight:i%9===8||!sameCage(i+1)?'1px dashed #b49142':undefined,
          borderBottom:i>=72||!sameCage(i+9)?'1px dashed #b49142':undefined,
          borderLeft:i%9===0||!sameCage(i-1)?'1px dashed #b49142':undefined,
        } : {};
        const related=selected!==null&&(Math.floor(i/9)===row||i%9===col||Math.floor(Math.floor(i/9)/3)===Math.floor(row/3)&&Math.floor((i%9)/3)===Math.floor(col/3));
        const matching=!!current&&value===current;
        const isCageLabel=!!cage&&Math.min(...cage.cells)===i;
        return <button key={i} role="gridcell" aria-label={`Ô ${Math.floor(i/9)+1}, ${i%9+1}${value!=='0' ? `, ${value}` : ', trống'}`} className={`cell ${isGiven?'given':''} ${selected===i?'selected':''} ${related?'related':''} ${matching?'matching':''} ${wrong.includes(i)?'wrong':''} ${cage&&kind==='killer'?'cage':''}`} style={edges} onClick={()=>!paused&&setSelected(i)} onDoubleClick={()=>!isGiven&&selected===i&&onInput(0)} data-testid={`cell-${i}`}>
          {isCageLabel&&kind==='killer'&&<span className="cage-sum">{cage.sum}</span>}
          {value!=='0'?value:<span className="notes-grid">{(notes[i]||[]).map(n=><span key={n}>{n}</span>)}</span>}
        </button>;
      })}
    </div>
    <div className="board-meta"><span>{kind==='killer'?'Đường nét đứt = lồng tổng':'Chọn ô rồi nhập số'}</span><span>↑ ↓ ← → · 1—9</span></div>
  </div>;
}

function NumberPad({onNumber}:{onNumber:(n:number)=>void}) {
  return <div className="numpad">{Array.from({length:9},(_,i)=><button key={i} onClick={()=>onNumber(i+1)} data-testid={`button-number-${i+1}`}>{i+1}</button>)}</div>;
}

function SoloGame() {
  const [puzzle,setPuzzle]=useState<SudokuPuzzle|null>(null);
  const [board,setBoard]=useState('0'.repeat(81));
  const [selected,setSelected]=useState<number|null>(null);
  const [notes,setNotes]=useState<Record<number,number[]>>({});
  const [noteMode,setNoteMode]=useState(false);
  const [paused,setPaused]=useState(false);
  const [elapsed,setElapsed]=useState(0);
  const [mistakes,setMistakes]=useState(0);
  const [wrong,setWrong]=useState<number[]>([]);
  const [message,setMessage]=useState('');
  const [undo,setUndo]=useState<string[]>([]);
  const check=useCheckSudokuBoard();
  const hint=useGetSudokuHint();
  const newPuzzle=useCreateSudokuPuzzle();
  const timerRef=useRef<number|null>(null);

  useEffect(()=>{const event=(e:Event)=>{const p=(e as CustomEvent<SudokuPuzzle>).detail;if(p){setPuzzle(p);setBoard(p.board);setNotes({});setElapsed(0);setMistakes(0);setWrong([]);setPaused(false);setUndo([]);setMessage('')}};window.addEventListener('sudoku-solo-start',event);return()=>window.removeEventListener('sudoku-solo-start',event)},[]);
  useEffect(()=>{if(!puzzle||paused)return;timerRef.current=window.setInterval(()=>setElapsed(v=>v+1),1000);return()=>{if(timerRef.current)window.clearInterval(timerRef.current)}},[puzzle,paused]);
  const inputNumber=(num:number)=>{
    if(paused||!puzzle||selected===null||puzzle.board[selected]!=='0')return;
    setUndo(v=>[...v,board]); const next=board.split('');next[selected]=String(num);setBoard(next.join(''));setWrong([]);setMessage('');
    if(noteMode&&num){setNotes(v=>({...v,[selected]:[...(v[selected]||[]).filter(n=>n!==num),num].sort()}));next[selected]='0';setBoard(board);}
  };
  const erase=()=>{if(selected===null||!puzzle||puzzle.board[selected]!=='0'||paused)return;setUndo(v=>[...v,board]);const b=board.split('');b[selected]='0';setBoard(b.join(''));setNotes(v=>({...v,[selected]:[]}));setWrong([])};
  const undoMove=()=>{const last=undo[undo.length-1];if(last){setBoard(last);setUndo(v=>v.slice(0,-1));setWrong([])}};
  useEffect(()=>{
    const onKey=(e:KeyboardEvent)=>{if(!puzzle)return;if(/^[1-9]$/.test(e.key)){e.preventDefault();inputNumber(Number(e.key));}else if(e.key==='Backspace'||e.key==='Delete'){e.preventDefault();erase()}else if(selected!==null&&['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)){e.preventDefault();const row=Math.floor(selected/9),col=selected%9;setSelected(Math.max(0,Math.min(80,selected+(e.key==='ArrowUp'?-9:e.key==='ArrowDown'?9:e.key==='ArrowLeft'?(col===0?0:-1):(col===8?0:1))))) }else if(e.key.toLowerCase()==='n')setNoteMode(v=>!v)};
    window.addEventListener('keydown',onKey);return()=>window.removeEventListener('keydown',onKey);
  });
  const verify=()=>{if(!puzzle)return;check.mutate({puzzleId:puzzle.id,data:{board}}, {onSuccess:r=>{setWrong(r.wrongIndices);setMistakes(r.mistakes);setMessage(r.solved?'Hoàn thành. Bàn đấu đã được xác nhận.':`${r.correctCells} ô chính xác · ${r.mistakes} lỗi trong lượt kiểm tra.`)},onError:e=>setMessage(e.message||'Không thể kiểm tra lúc này.')})};
  const askHint=()=>{if(!puzzle)return;hint.mutate({puzzleId:puzzle.id,data:{board}}, {onSuccess:r=>{setUndo(v=>[...v,board]);const b=board.split('');b[r.index]=String(r.value);setBoard(b.join(''));setSelected(r.index);setMessage(r.message);},onError:e=>setMessage(e.message||'Chưa thể lấy gợi ý.')})};
  const generate=()=>newPuzzle.mutate({data:{kind:puzzle?.kind||'classic',difficulty:puzzle?.difficulty||'medium'}},{onSuccess:p=>{setPuzzle(p);setBoard(p.board);setElapsed(0);setMistakes(0);setNotes({});setWrong([]);setMessage('');setUndo([]);setPaused(false)},onError:e=>setMessage(e.message||'Không thể tạo câu đố mới.')});
  if(!puzzle) return <div className="app-shell"><Header/><main className="layout-main">
    <div className="hero-grid" style={{minHeight:390}}>
      <div><div className="eyebrow">Một bàn. Một mình bạn.</div><h1 className="hero-title">Mỗi ô là<br/><span>một quyết định.</span></h1><p className="lead">Chọn luật chơi, đặt độ khó rồi bắt đầu. Không cần tài khoản — chỉ cần một nước đi đúng.</p><div className="feature-row"><div className="feature"><strong>Classic & Killer</strong><p>Hai biến thể, sáu cấp độ thử thách.</p></div><div className="feature"><strong>Đấu cùng bạn bè</strong><p>Tạo phòng riêng và gửi mã mời.</p></div></div></div>
      <div className="panel setup-panel">
        <div className="eyebrow">Thiết lập ván đấu</div><h2 className="display" style={{fontSize:28,margin:'7px 0 22px'}}>Chọn thử thách</h2>
        <HomeSetup/>
      </div>
    </div>
  </main></div>;
  return <div className="app-shell"><Header/><main className="game-wrap">
    <div className="game-heading"><div><Link href="/" className="eyebrow" style={{textDecoration:'none',display:'inline-flex',gap:6,alignItems:'center'}}><ArrowLeft size={12}/> Trở về sảnh</Link><h1 className="display" style={{fontSize:34,margin:'9px 0 0'}}>{puzzle.kind==='killer'?'Killer Sudoku':'Sudoku cổ điển'} <span style={{color:'#d9ad4e'}}>· {display(puzzle.difficulty)}</span></h1><div className="subtle" style={{fontSize:12,marginTop:5}}>Ván cá nhân · Chơi theo nhịp của bạn</div></div><button className="secondary-button" onClick={generate} disabled={newPuzzle.isPending} data-testid="button-new-puzzle"><RotateCcw size={14}/>{newPuzzle.isPending?'Đang tạo...':'Ván mới'}</button></div>
    <div className="game-columns">
      <SudokuBoard board={board} givens={puzzle.board} cages={puzzle.cages} kind={puzzle.kind} selected={selected} setSelected={setSelected} notes={notes} wrong={wrong} paused={paused} onInput={inputNumber}/>
      <aside className="panel side-panel">
        <div className="section-head"><div><div className="eyebrow">Ván cá nhân</div><h2 className="display" style={{fontSize:23,margin:'5px 0 0'}}>Nhịp chơi</h2></div><button className="quiet-button" onClick={()=>setPaused(!paused)} data-testid="button-pause">{paused?<Play size={14}/>:<Pause size={14}/>} {paused?'Tiếp tục':'Tạm dừng'}</button></div>
        <div className="stat-grid"><div className="stat"><b>{fmtTime(elapsed)}</b><span>Thời gian</span></div><div className="stat"><b>{mistakes}</b><span>Lỗi ghi nhận</span></div></div>
        {paused&&<div className="error-box" style={{borderColor:'#7f6939',background:'#302a1d',color:'#e9d18e',marginBottom:14}}>Đã tạm dừng. Bảng được khóa cho đến khi bạn tiếp tục.</div>}
        <div className="section-head"><span className="field-label" style={{margin:0}}>Nhập số</span><span className="subtle" style={{fontSize:10}}>Phím N để ghi chú</span></div>
        <NumberPad onNumber={inputNumber}/>
        <div className="tool-row"><button className={`secondary-button ${noteMode?'active':''}`} onClick={()=>setNoteMode(v=>!v)} data-testid="button-notes">{noteMode?'Ghi chú: bật':'Ghi chú'}</button><button className="secondary-button" onClick={erase} data-testid="button-erase"><Eraser size={14}/> Xóa</button><button className="secondary-button" onClick={undoMove} disabled={!undo.length} data-testid="button-undo"><RotateCcw size={14}/> Hoàn tác</button></div>
        <div className="divider"/>
        <div className="tool-row"><button className="secondary-button" onClick={askHint} disabled={hint.isPending} data-testid="button-hint"><Lightbulb size={14}/>{hint.isPending?'Đang tìm...':'Gợi ý'}</button><button className="primary-button" style={{flex:1}} onClick={verify} disabled={check.isPending} data-testid="button-check"><Check size={14}/>{check.isPending?'Đang kiểm tra...':'Kiểm tra'}</button></div>
        <p className="toastline" style={{margin:'12px 0 0'}} role="status" data-testid="status-game-message">{message}</p>
        {(check.isError||hint.isError||newPuzzle.isError)&&<div className="error-box" style={{marginTop:10}}>Kết nối gặp sự cố. Hãy thử lại sau.</div>}
      </aside>
    </div>
    {paused&&<div className="modal-cover"><div className="panel modal-box"><div className="eyebrow">Tạm nghỉ</div><h2 className="display" style={{fontSize:38}}>Bàn đấu đang chờ</h2><p className="subtle">Đồng hồ dừng lại. Khi sẵn sàng, hãy tiếp tục.</p><button className="primary-button" onClick={()=>setPaused(false)} data-testid="button-resume"><Play size={14}/> Tiếp tục ván đấu</button></div></div>}
  </main></div>;
}

function HomeSetup() {
  const [,navigate]=useLocation();
  const [kind,setKind]=useState<Kind>('classic');
  const [difficulty,setDifficulty]=useState<Difficulty>('medium');
  const [nickname,setNickname]=useState('');
  const [code,setCode]=useState('');
  const [maxPlayers,setMaxPlayers]=useState(4);
  const [error,setError]=useState('');
  const create=useCreateSudokuPuzzle(), room=useCreateSudokuRoom(), join=useJoinSudokuRoom();
  const launch=()=>create.mutate({data:{kind,difficulty}},{onSuccess:p=>window.dispatchEvent(new CustomEvent('sudoku-solo-start',{detail:p})),onError:e=>setError(e.message||'Không thể tạo câu đố.')});
  const createRoom=()=>{if(!nickname.trim()){setError('Nhập biệt danh để tạo phòng.');return}room.mutate({data:{nickname:nickname.trim(),kind,difficulty,maxPlayers}},{onSuccess:s=>{sessionStorage.setItem(tokenKey,s.playerToken);navigate(`/room/${s.room.code}`)},onError:e=>setError(e.message||'Không thể tạo phòng.')})};
  const joinRoom=()=>{if(!nickname.trim()){setError('Nhập biệt danh để tham gia.');return}if(!/^[A-Z0-9]{6}$/.test(code)){setError('Mã phòng cần đúng 6 ký tự.');return}join.mutate({data:{nickname:nickname.trim(),code}},{onSuccess:s=>{sessionStorage.setItem(tokenKey,s.playerToken);navigate(`/room/${s.room.code}`)},onError:e=>setError(e.message||'Không thể tham gia phòng.')})};
  const pending=create.isPending||room.isPending||join.isPending;
  return <><div style={{marginBottom:17}}><label className="field-label">Biến thể</label><div className="segmented"><button className={kind==='classic'?'active':''} onClick={()=>setKind('classic')} data-testid="button-kind-classic">Cổ điển</button><button className={kind==='killer'?'active':''} onClick={()=>setKind('killer')} data-testid="button-kind-killer">Killer</button></div></div>
    <div style={{marginBottom:17}}><label className="field-label">Độ khó</label><select className="select-field" value={difficulty} onChange={e=>setDifficulty(e.target.value as Difficulty)} data-testid="select-difficulty">{difficulties.map(d=><option key={d} value={d}>{display(d)}</option>)}</select></div>
    <button className="primary-button" style={{width:'100%'}} onClick={launch} disabled={pending} data-testid="button-start-solo">{create.isPending?'Đang tạo bàn...':<><Play size={14}/> Chơi một mình</>}</button>
    <div className="divider"/>
    <label className="field-label">Biệt danh <span style={{fontWeight:400,textTransform:'none',letterSpacing:0}}>· không cần tài khoản</span></label><input className="field" maxLength={24} placeholder="Tên bạn muốn dùng" value={nickname} onChange={e=>setNickname(e.target.value)} data-testid="input-nickname"/>
    <div style={{display:'flex',gap:8,marginTop:10}}><button className="secondary-button" style={{flex:1}} onClick={createRoom} disabled={pending} data-testid="button-create-room">{room.isPending?'Đang mở phòng':'Tạo phòng riêng'}</button><select className="select-field" style={{width:91,padding:'9px 7px'}} value={maxPlayers} onChange={e=>setMaxPlayers(Number(e.target.value))} aria-label="Số người tối đa">{Array.from({length:11},(_,i)=>i+2).map(n=><option key={n} value={n}>{n} người</option>)}</select></div>
    <div style={{display:'flex',gap:8,marginTop:9}}><input className="field mono" maxLength={6} placeholder="MÃ PHÒNG" value={code} onChange={e=>setCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g,''))} data-testid="input-room-code"/><button className="secondary-button" disabled={pending} onClick={joinRoom} data-testid="button-join-room">Tham gia</button></div>
    {error&&<div className="error-box" role="alert" style={{marginTop:12}}>{error}</div>}
    {(create.isError||room.isError||join.isError)&&<div className="error-box" style={{marginTop:10}}>Có lỗi kết nối. Vui lòng thử lại.</div>}
  </>;
}

function RoomPage() {
  const {code=''}=useParams<{code:string}>();
  const [,navigate]=useLocation();
  const token=sessionStorage.getItem(tokenKey);
  const [nickname,setNickname]=useState('');
  const [selected,setSelected]=useState<number|null>(null);
  const [board,setBoard]=useState('');
  const [notes,setNotes]=useState<Record<number,number[]>>({});
  const [wrong,setWrong]=useState<number[]>([]);
  const [undo,setUndo]=useState<string[]>([]);
  const [noteMode,setNoteMode]=useState(false);
  const [toast,setToast]=useState('');
  const [now,setNow]=useState(Date.now());
  const client=useQueryClient();
  const keyHandler=useRef<(e:KeyboardEvent)=>void>(()=>undefined);
  const progressQueue=useRef<Promise<void>>(Promise.resolve());
  const roomQuery=useGetSudokuRoom(code,{query:{enabled:!!token,queryKey:getGetSudokuRoomQueryKey(code),refetchInterval:1000}});
  const snapshot=roomQuery.data as RoomSnapshot|undefined;
  const join=useJoinSudokuRoom();
  const update=useUpdateSudokuRoom();
  const start=useStartSudokuRoom();
  const progress=useUpdateSudokuProgress();
  const replay=useReplaySudokuRoom();
  useEffect(()=>{const id=window.setInterval(()=>setNow(Date.now()),250);return()=>window.clearInterval(id)},[]);
  useEffect(()=>{const key=(e:KeyboardEvent)=>keyHandler.current(e);window.addEventListener('keydown',key);return()=>window.removeEventListener('keydown',key)},[]);
  const initializedRound=useRef('');
  useEffect(()=>{if(snapshot?.puzzle){const key=`${snapshot.puzzle.id}:${snapshot.round}`;if(initializedRound.current!==key){initializedRound.current=key;setBoard(snapshot.myBoard);setWrong([]);setNotes({});setUndo([])}}},[snapshot?.puzzle?.id,snapshot?.round,snapshot?.myBoard]);
  const sendProgress=(next:string)=>{setBoard(next);setToast('');progressQueue.current=progressQueue.current.catch(()=>undefined).then(async()=>{const result=await progress.mutateAsync({code,data:{board:next}});setWrong(result.wrongIndices)}).catch(e=>setToast(e instanceof Error?e.message:'Đang chờ kết nối lại...'))};
  const saveProgress=(next:string)=>{setUndo(items=>[...items,board]);sendProgress(next)};
  const undoMove=()=>{const previous=undo[undo.length-1];if(previous!==undefined){setUndo(items=>items.slice(0,-1));sendProgress(previous)}};
  const enterRoom=()=>{if(!nickname.trim())return setToast('Hãy nhập biệt danh để vào phòng.');join.mutate({data:{nickname:nickname.trim(),code:code.toUpperCase()}},{onSuccess:s=>{sessionStorage.setItem(tokenKey,s.playerToken);client.invalidateQueries({queryKey:getGetSudokuRoomQueryKey(code)})},onError:e=>setToast(e.message||'Không thể tham gia phòng này.')})};
  const roomError=roomQuery.error as Error|undefined;
  const copyInvite=async()=>{try{await navigator.clipboard.writeText(`${window.location.origin}/room/${code}`);setToast('Đã sao chép liên kết mời.')}catch{setToast('Không thể sao chép liên kết trên thiết bị này.')}}
  if(!token)return <div className="app-shell"><Header/><main className="layout-main"><div className="panel setup-panel" style={{maxWidth:510,margin:'40px auto'}}><Link href="/" className="eyebrow" style={{textDecoration:'none',display:'inline-flex',gap:5,alignItems:'center'}}><ArrowLeft size={12}/> Sảnh chính</Link><div className="eyebrow" style={{marginTop:27}}>Lời mời đến bàn đấu</div><h1 className="display" style={{fontSize:50,margin:'5px 0 12px'}}>Phòng <span style={{color:'#d9ad4e'}}>{code}</span></h1><p className="subtle" style={{fontSize:13,lineHeight:1.7}}>Chọn biệt danh để tham gia. Tiến trình của bạn sẽ được lưu trong phòng này.</p><label className="field-label">Biệt danh</label><input className="field" maxLength={24} placeholder="Tên hiển thị của bạn" value={nickname} onChange={e=>setNickname(e.target.value)} data-testid="input-join-nickname"/><button className="primary-button" style={{width:'100%',marginTop:12}} onClick={enterRoom} disabled={join.isPending} data-testid="button-join-invite">{join.isPending?'Đang kết nối...':'Tham gia phòng'}</button>{toast&&<div className="error-box" style={{marginTop:12}}>{toast}</div>}{join.isError&&<div className="error-box" style={{marginTop:12}}>{join.error.message}</div>}</div></main></div>;
  if(roomQuery.isLoading||!snapshot)return <div className="app-shell"><Header/><main className="layout-main"><div className="panel" style={{padding:28,maxWidth:760,margin:'30px auto'}}><div className="skeleton" style={{height:18,width:160,marginBottom:18}}/><div className="skeleton" style={{height:46,width:280,marginBottom:20}}/><div className="skeleton" style={{height:180}}/>{roomError&&<div style={{marginTop:20}}><div className="error-box">{roomError.message||'Không thể tải phòng.'}</div><button className="secondary-button" style={{marginTop:12}} onClick={()=>roomQuery.refetch()} data-testid="button-retry-room">Thử kết nối lại</button></div>}</div></main></div>;
  const mine=snapshot.players.find(p=>p.id===snapshot.myPlayerId);
  const isHost=snapshot.myPlayerId===snapshot.hostPlayerId;
  const serverOffset=Date.parse(snapshot.serverNow)-now;
  const clock=now+serverOffset;
  const countdown=snapshot.startsAt?Math.max(0,Math.ceil((Date.parse(snapshot.startsAt)-clock)/1000)):0;
  const elapsed=snapshot.startsAt?Math.max(0,clock-Date.parse(snapshot.startsAt)):0;
  const input=(n:number)=>{if(snapshot.phase!=='playing'||mine?.completedAt||selected===null||!snapshot.puzzle||snapshot.puzzle.board[selected]!=='0')return;const next=board.split('');next[selected]=String(n);if(noteMode){setNotes(v=>({...v,[selected]:[...(v[selected]||[]).filter(x=>x!==n),n].sort()}));return}saveProgress(next.join(''))};
  const erase=()=>{if(selected===null||!snapshot.puzzle||snapshot.phase!=='playing'||mine?.completedAt||snapshot.puzzle.board[selected]!=='0')return;const next=board.split('');next[selected]='0';saveProgress(next.join(''));setNotes(v=>({...v,[selected]:[]}))};
  keyHandler.current=(e)=>{if(/^[1-9]$/.test(e.key)){e.preventDefault();input(Number(e.key))}else if(e.key==='Backspace'||e.key==='Delete')erase()};
  const changeSettings=(kind:Kind,difficulty:Difficulty)=>update.mutate({code,data:{kind,difficulty}},{onSuccess:()=>client.invalidateQueries({queryKey:getGetSudokuRoomQueryKey(code)}),onError:e=>setToast(e.message||'Không thể đổi thiết lập.')});
  const invite=async()=>copyInvite();
  return <div className="app-shell"><Header/><main className="game-wrap">
    <div className="game-heading"><div><Link href="/" className="eyebrow" style={{display:'inline-flex',alignItems:'center',gap:6,textDecoration:'none'}}><ArrowLeft size={12}/> Rời bàn</Link><h1 className="display" style={{fontSize:36,margin:'8px 0 0'}}>Phòng <span style={{color:'#d9ad4e'}}>{snapshot.code}</span></h1><div className="subtle" style={{fontSize:12,marginTop:4}}>Ván {snapshot.round} · {snapshot.kind==='killer'?'Killer Sudoku':'Sudoku cổ điển'} · {display(snapshot.difficulty)}</div></div><div style={{display:'flex',gap:8,alignItems:'center'}}><span className={`online-dot ${roomQuery.isError?'offline-dot':''}`} title={roomQuery.isError?'Mất kết nối':roomQuery.isFetching?'Đang đồng bộ':'Đã kết nối'}/><span className="subtle" style={{fontSize:10}}>{roomQuery.isError?'Mất kết nối':roomQuery.isFetching?'Đang đồng bộ':'Đã kết nối'}</span><button className="secondary-button" onClick={invite} data-testid="button-copy-invite"><Copy size={14}/> Mời bạn</button></div></div>
    {snapshot.phase==='waiting'&&<div className="room-layout"><section className="panel" style={{padding:23}}><div className="section-head"><div><div className="eyebrow">Phòng chờ · {snapshot.players.length}/{snapshot.maxPlayers} người</div><h2 className="display" style={{fontSize:29,margin:'5px 0 0'}}>Chờ đủ đội hình</h2></div><button className="secondary-button" onClick={invite} data-testid="button-copy-code"><Copy size={14}/> Sao chép lời mời</button></div><div className="field-label">Mã phòng · <span className="mono" style={{fontSize:15,color:'#e4c36d'}}>{snapshot.code}</span></div><div style={{display:'flex',gap:12,flexWrap:'wrap',margin:'17px 0 22px'}}>{isHost?<><label style={{flex:1,minWidth:160}}><span className="field-label">Biến thể</span><select className="select-field" value={snapshot.kind} onChange={e=>changeSettings(e.target.value as Kind,snapshot.difficulty)} disabled={update.isPending} data-testid="select-room-kind"><option value="classic">Cổ điển</option><option value="killer">Killer Sudoku</option></select></label><label style={{flex:1,minWidth:160}}><span className="field-label">Độ khó</span><select className="select-field" value={snapshot.difficulty} onChange={e=>changeSettings(snapshot.kind,e.target.value as Difficulty)} disabled={update.isPending} data-testid="select-room-difficulty">{difficulties.map(d=><option key={d} value={d}>{display(d)}</option>)}</select></label></>:<div className="subtle" style={{fontSize:12}}>Chủ phòng đang chọn luật chơi.</div>}</div><div className="divider"/><div className="section-head"><span className="field-label" style={{margin:0}}>Người chơi</span><span className="mono subtle" style={{fontSize:10}}>{snapshot.players.filter(p=>p.online).length} ĐANG KẾT NỐI</span></div>{snapshot.players.map(p=><div className="player-row" key={p.id} data-testid={`player-${p.id}`}><div className="player-avatar">{p.nickname.slice(0,1).toUpperCase()}</div><div style={{flex:1}}><strong style={{fontSize:13}}>{p.nickname}{p.id===snapshot.myPlayerId?' (Bạn)':''}</strong><div className="subtle" style={{fontSize:10,marginTop:3}}>{p.isHost?'Chủ phòng':'Người chơi'}</div></div>{p.isHost&&<Crown size={15} color="#d9ad4e"/>}<span className={`online-dot ${p.online?'':'offline-dot'}`} title={p.online?'Đang trực tuyến':'Đã mất kết nối'}/></div>)}{isHost?<button className="primary-button" style={{width:'100%',marginTop:21}} onClick={()=>start.mutate({code},{onSuccess:()=>client.invalidateQueries({queryKey:getGetSudokuRoomQueryKey(code)}),onError:e=>setToast(e.message||'Không thể bắt đầu.')})} disabled={start.isPending||snapshot.players.length<2} data-testid="button-start-room"><Play size={14}/>{start.isPending?'Đang khởi động...':snapshot.players.length<2?'Cần thêm người chơi':'Bắt đầu ván đấu'}</button>:<div className="toastline" style={{marginTop:20}}>Chủ phòng sẽ bắt đầu khi mọi người sẵn sàng.</div>}</section><aside className="panel side-panel"><div className="eyebrow">Quy tắc bàn đấu</div><h3 className="display" style={{fontSize:24,margin:'6px 0 12px'}}>Cùng một câu đố</h3><p className="subtle" style={{fontSize:12,lineHeight:1.7}}>Mỗi người tự điền trên bảng riêng. Tiến độ tổng hợp hiển thị trực tiếp, thứ hạng được xác nhận bởi máy chủ.</p><div className="divider"/><div className="mono" style={{fontSize:11,color:'#d4b85f',lineHeight:1.8}}>01 — Cùng thời điểm bắt đầu<br/>02 — Không tiết lộ lời giải<br/>03 — Hoàn thành hợp lệ mới tính giờ</div></aside></div>}
    {(snapshot.phase==='countdown'||snapshot.phase==='playing')&&snapshot.puzzle&&<>{snapshot.phase==='countdown'&&<div className="panel" style={{padding:16,marginBottom:18,textAlign:'center'}}><div className="eyebrow">Cùng bắt đầu sau</div><div className="countdown" data-testid="text-countdown">{countdown||'VÀO!'}</div></div>}{!!mine?.completedAt&&snapshot.phase==='playing'&&<div className="panel" style={{padding:14,marginBottom:16}} data-testid="status-player-finished">Bạn đã hoàn thành lúc {fmtTime(mine.elapsedMs??0)}. Hãy chờ những người chơi còn lại để chốt bảng xếp hạng.</div>}<div className="game-columns"><div><SudokuBoard board={board||snapshot.myBoard} givens={snapshot.puzzle.board} cages={snapshot.puzzle.cages} kind={snapshot.kind} selected={selected} setSelected={setSelected} notes={notes} wrong={wrong} paused={snapshot.phase!=='playing'||!!mine?.completedAt} onInput={input}/><div className="panel" style={{padding:17,marginTop:15}}><div className="section-head"><span className="field-label" style={{margin:0}}>Tiến độ người chơi</span><Users size={16} color="#d9ad4e"/></div>{snapshot.players.map(p=><div key={p.id} style={{display:'grid',gridTemplateColumns:'1fr auto',gap:10,alignItems:'center',margin:'13px 0'}}><div style={{fontSize:11}}>{p.nickname}{p.id===snapshot.myPlayerId?' · bạn':''}</div><div className="mono" style={{fontSize:10,color:'#cfb36b'}}>{p.correctCells} chính xác</div><div style={{gridColumn:'1 / -1',height:4,background:'#11141a',borderRadius:4,overflow:'hidden'}}><div style={{height:'100%',width:`${Math.min(100,p.correctCells/81*100)}%`,background:p.id===snapshot.myPlayerId?'#d9ad4e':'#4d9c83',transition:'width .3s'}}/></div></div>)}</div></div><aside className="panel side-panel"><div className="section-head"><div><div className="eyebrow">Đang thi đấu</div><h2 className="display" style={{fontSize:25,margin:'5px 0 0'}}>Đồng hồ chung</h2></div><Wifi size={18} color="#62b492"/></div><div className="stat-grid"><div className="stat"><b>{fmtTime(mine?.elapsedMs??elapsed)}</b><span>Thời gian máy chủ</span></div><div className="stat"><b>{mine?.filled??0}<small style={{fontSize:12,color:'#a8a9ad'}}>/81</small></b><span>Ô đã điền</span></div></div><span className="field-label">Nhập số</span><NumberPad onNumber={input}/><div className="tool-row"><button className={`secondary-button ${noteMode?'active':''}`} onClick={()=>setNoteMode(v=>!v)} data-testid="button-room-notes">{noteMode?'Ghi chú bật':'Ghi chú'}</button><button className="secondary-button" onClick={erase} data-testid="button-room-erase"><Eraser size={14}/> Xóa ô</button><button className="secondary-button" onClick={undoMove} disabled={!undo.length||progress.isPending} data-testid="button-room-undo"><RotateCcw size={14}/> Hoàn tác</button></div><div className="divider"/><div className="toastline" role="status">{mine?.completedAt?'Bạn đã hoàn thành — chờ kết quả đội hình.':toast||(progress.isPending?'Đang lưu tiến trình...':progress.isError?'Mất kết nối — thử lại nước đi.':'Tiến trình tự động đồng bộ.')}</div>{roomQuery.isError&&<button className="secondary-button" style={{width:'100%',marginTop:12}} onClick={()=>roomQuery.refetch()} data-testid="button-room-reconnect"><WifiOff size={14}/> Kết nối lại</button>}</aside></div></>}
    {snapshot.phase==='finished'&&<div className="room-layout"><section className="panel" style={{padding:24}}><div className="eyebrow">Ván {snapshot.round} · Đã kết thúc</div><h2 className="display" style={{fontSize:42,margin:'5px 0 4px'}}>Kết quả bàn đấu</h2><p className="subtle" style={{fontSize:12}}>Thành tích được xác nhận từ máy chủ. Hẹn gặp lại ở ván tiếp theo.</p><div className="divider"/>{snapshot.leaderboard.map(entry=><div key={entry.playerId} className="player-row"><div className="player-avatar" style={{background:entry.place===1?'#504323':'#34302a',color:entry.place===1?'#f0cd70':undefined}}>{String(entry.place).padStart(2,'0')}</div><div style={{flex:1}}><strong>{entry.nickname}</strong><div className="subtle" style={{fontSize:10,marginTop:3}}>{entry.playerId===snapshot.winnerId?'Người về nhất':'Đã hoàn thành'}</div></div><div className="mono" style={{color:'#d3b662',fontSize:13}}>{fmtTime(entry.elapsedMs)}</div></div>)}{snapshot.leaderboard.length===0&&<div className="subtle">Chưa có kết quả hoàn thành.</div>}{isHost&&<button className="primary-button" style={{width:'100%',marginTop:22}} onClick={()=>replay.mutate({code},{onSuccess:()=>{setNotes({});setWrong([]);client.invalidateQueries({queryKey:getGetSudokuRoomQueryKey(code)})},onError:e=>setToast(e.message||'Không thể bắt đầu lại.')})} disabled={replay.isPending} data-testid="button-replay"><RotateCcw size={14}/>{replay.isPending?'Đang chuẩn bị...':'Chơi lại cùng phòng'}</button>}</section><aside className="panel side-panel"><div className="eyebrow">Cạnh tranh lành mạnh</div><h3 className="display" style={{fontSize:25,margin:'8px 0'}}>Một ván nữa?</h3><p className="subtle" style={{fontSize:12,lineHeight:1.7}}>Chủ phòng có thể mở ván mới. Mã mời vẫn giữ nguyên để cả đội quay lại.</p><button className="secondary-button" style={{width:'100%'}} onClick={invite}><Copy size={14}/> Sao chép mã mời</button></aside></div>}
    {toast&&<div className="toastline" style={{marginTop:12}} role="status">{toast}</div>}
    {roomQuery.isError&&<div className="error-box" style={{marginTop:12}}><div>Kết nối đến phòng bị gián đoạn. Tiến trình đang lưu cục bộ trên máy chủ khi kết nối lại.</div><button className="secondary-button" style={{marginTop:10}} onClick={()=>roomQuery.refetch()} data-testid="button-retry-room"><WifiOff size={13}/> Thử kết nối lại</button></div>}
  </main></div>;
}

function RoutedErrorBoundary({children}:{children:ReactNode}) { const [location]=useLocation(); return <ErrorBoundary resetKey={location}>{children}</ErrorBoundary>; }
function Router() { return <RoutedErrorBoundary><Switch><Route path="/" component={SoloGame}/><Route path="/room/:code" component={RoomPage}/><Route component={NotFound}/></Switch></RoutedErrorBoundary>; }
function App() {
  useEffect(()=>{setAuthTokenGetter(()=>sessionStorage.getItem(tokenKey))},[]);
  return <QueryClientProvider client={queryClient}><TooltipProvider><WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/,'')}><Router/></WouterRouter><Toaster/></TooltipProvider></QueryClientProvider>;
}

export default App;
