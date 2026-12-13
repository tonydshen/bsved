import { DEFAULT_CARD_BG, DEFAULT_CARD_TEXT, type CardLook } from '../../engine/types';
import { api, baseName, fileUrl } from './lib';

const PREVIEW_W = 240; // px; the real card is designed on a 1280-wide frame

export interface PreviewLine { text: string; size: number; bold: boolean }

/** A small stand-in for the card, so colour and size changes can be judged without making a preview. */
export function CardPreview({ look, lines }: { look: CardLook; lines: PreviewLine[] }) {
  const k = PREVIEW_W / 1280;
  const edge = look.bgImage ? '0 0 3px #000, 0 1px 3px #000' : undefined;
  return (
    <div
      className="cardprev"
      style={{
        width: PREVIEW_W,
        backgroundColor: look.bgColor,
        backgroundImage: look.bgImage ? `url("${fileUrl(look.bgImage)}")` : undefined,
      }}
    >
      {lines.map((l, i) => (
        <div key={i} style={{ color: look.textColor, fontSize: Math.max(5, l.size * k), fontWeight: l.bold ? 700 : 600, textShadow: edge }}>
          {l.text}
        </div>
      ))}
    </div>
  );
}

/** Background colour, background picture and text colour: shared by the Cover and Ending tabs. */
export function CardLookControls({ look, onChange }: { look: CardLook; onChange: (patch: Partial<CardLook>) => void }) {
  const chooseImage = async () => {
    const file = await api.pick.image();
    if (file) onChange({ bgImage: file });
  };
  return (
    <>
      <div className="colorrow">
        <label className="color">Background
          <input type="color" value={look.bgColor} onChange={(e) => onChange({ bgColor: e.target.value.toUpperCase() })} />
        </label>
        <label className="color">Text colour
          <input type="color" value={look.textColor} onChange={(e) => onChange({ textColor: e.target.value.toUpperCase() })} />
        </label>
        <button type="button" className="ghost small" onClick={() => onChange({ bgColor: DEFAULT_CARD_BG, textColor: DEFAULT_CARD_TEXT })}>
          Reset colours
        </button>
      </div>
      <div className="colorrow">
        <button type="button" onClick={chooseImage}>{look.bgImage ? 'Change picture…' : 'Use a picture as the background…'}</button>
        {look.bgImage && (
          <>
            <span className="muted small" title={look.bgImage}>{baseName(look.bgImage)}</span>
            <button type="button" className="ghost small" onClick={() => onChange({ bgImage: undefined })}>Remove picture</button>
          </>
        )}
      </div>
    </>
  );
}
