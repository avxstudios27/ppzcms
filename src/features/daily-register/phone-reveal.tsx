import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Artwork } from "@/components/portal/artwork";

const revealEvent = "ppz-phone-reveal";
export function PhoneReveal({ name, phone, hasPhone, loadPhone }: {
  name: string; phone?: string; hasPhone?: boolean; loadPhone?: () => Promise<string>;
}) {
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const generation = useRef(0);
  const pointerType = useRef("");
  const showing = useRef(false);
  const [tip, setTip] = useState<{ left: number; top: number; text: string } | null>(null);
  const available = Boolean(phone || hasPhone);

  function hide() {
    generation.current++;
    showing.current = false;
    setTip(null);
  }

  function reveal() {
    const bounds = button.current?.getBoundingClientRect();
    if (!bounds || showing.current) return;
    window.dispatchEvent(new CustomEvent(revealEvent, { detail: id }));
    const request = ++generation.current;
    showing.current = true;
    const position = {
      left: Math.max(8, Math.min(window.innerWidth - 174, bounds.left - 65)),
      top: bounds.top < 50 ? bounds.bottom + 4 : bounds.top - 39,
    };
    if (phone) setTip({ ...position, text: `+91 ${phone}` });
    else if (loadPhone) {
      setTip({ ...position, text: "Loading…" });
      loadPhone().then((number) => {
        if (generation.current === request) setTip({ ...position, text: number ? `+91 ${number}` : "Phone unavailable" });
      }).catch(() => {
        if (generation.current === request) setTip({ ...position, text: "Phone unavailable" });
      });
    }
  }

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (showing.current && event.target instanceof Node && !container.current?.contains(event.target)) hide();
    };
    const escape = (event: globalThis.KeyboardEvent) => { if (showing.current && event.key === "Escape") hide(); };
    const other = (event: Event) => { if (showing.current && (event as CustomEvent<string>).detail !== id) hide(); };
    const movement = () => { if (showing.current) hide(); };
    window.addEventListener(revealEvent, other);
    window.addEventListener("resize", movement);
    window.addEventListener("scroll", movement, true);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      movement();
      window.removeEventListener(revealEvent, other);
      window.removeEventListener("resize", movement);
      window.removeEventListener("scroll", movement, true);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [id]);

  return <div ref={container} className="register-customer"
    onPointerEnter={(event) => { if (event.pointerType === "mouse" && available) reveal(); }}
    onPointerLeave={(event) => { if (event.pointerType === "mouse" && !button.current?.matches(":focus-visible")) hide(); }}>
    <span title={name}>{name}</span>
    {available && <button type="button" ref={button} className="icon-button register-phone" aria-label={`Show phone number for ${name}`}
      aria-describedby={tip ? id : undefined}
      onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) reveal(); }}
      onBlur={hide}
      onPointerDown={(event) => { pointerType.current = event.pointerType; }}
      onClick={(event) => {
        event.stopPropagation();
        if (event.detail > 0 && pointerType.current === "touch" && showing.current) hide();
        else reveal();
      }}>
      <Artwork name="phone" size={16} />
    </button>}
    {tip && createPortal(<div id={id} className="register-phone-tooltip" role="tooltip" style={{ left: tip.left, top: tip.top }}>{tip.text}</div>, document.body)}
  </div>;
}
