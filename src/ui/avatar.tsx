export function Avatar({ src, name, size = 40 }: { src?: string; name: string; size?: number }) {
  const style = { width: size, height: size };
  return src ? (
    <img src={src} alt="" className="shrink-0 rounded-full object-cover" style={style} />
  ) : (
    <div className="grid shrink-0 place-items-center rounded-full bg-ink-700 text-ink-300" style={style}>
      {name.slice(0, 1).toUpperCase()}
    </div>
  );
}
