import { useEffect } from 'react';
import { dismissHomeUndo, useHomeUndo } from './homeUndo';

export default function HomeUndoBar() {
  const last = useHomeUndo((s) => s.last);
  useEffect(() => dismissHomeUndo, []);
  if (!last) return null;
  return (
    <div className="dy-undo" role="status" key={last.id}>
      <span>{last.text}</span>
      <button type="button" onClick={() => { last.undo(); dismissHomeUndo(); }}>Undo</button>
    </div>
  );
}
