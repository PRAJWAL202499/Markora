export function PageControls({ next, previous, onNext, onPrevious, busy = false, first = false }: {
  next: string | null | undefined; previous: boolean; onNext: () => void; onPrevious: () => void; busy?: boolean; first?: boolean
}) {
  return <div className="pagination"><button className="button button-quiet" disabled={!previous || busy} onClick={onPrevious}>{first ? 'First page' : 'Previous'}</button>
    <button className="button button-quiet" disabled={!next || busy} onClick={onNext}>Next</button></div>;
}
