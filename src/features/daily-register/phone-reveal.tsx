import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Artwork } from "@/components/portal/artwork";

export function PhoneReveal({ name, phone }: { name: string; phone: string }) {
  const id = useId();
  const container = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);

  function reveal() {
    const bounds = button.current?.getBoundingClientRect();
    if (!bounds) return;
    setPosition({
      left: Math.min(window.innerWidth - 174, Math.max(8, bounds.left - 65)),
      top: bounds.top < 50 ? bounds.bottom + 4 : bounds.top - 39,
    });
  }

  const open = Boolean(position);
  useEffect(() => {
    if (!open) return;
    const hide = () => setPosition(null);
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !container.current?.contains(event.target)) hide();
    };
    const escape = (event: globalThis.KeyboardEvent) => { if (event.key === "Escape") hide(); };
    window.addEventListener("resize", hide);
    window.addEventListener("scroll", hide, true);
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("resize", hide);
      window.removeEventListener("scroll", hide, true);
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return <div ref={container} className="register-customer"
    onPointerEnter={(event) => { if (event.pointerType === "mouse" && phone) reveal(); }}
    onPointerLeave={(event) => { if (event.pointerType === "mouse" && button.current !== document.activeElement) setPosition(null); }}>
    <span>{name}</span>
    {phone && <button type="button" ref={button} className="icon-button register-phone" aria-label={`Show phone number for ${name}`}
      aria-describedby={open ? id : undefined}
      onFocus={(event) => { if (event.currentTarget.matches(":focus-visible")) reveal(); }}
      onBlur={() => setPosition(null)}
      onClick={(event) => {
        event.stopPropagation();
        const pointer = event.nativeEvent;
        if ("pointerType" in pointer && pointer.pointerType === "touch" && open) setPosition(null);
        else reveal();
      }}>
      <Artwork name="phone" size={16} />
    </button>}
    {position && createPortal(<div id={id} className="register-phone-tooltip" role="tooltip" style={position}>+91 {phone}</div>, document.body)}
  </div>;
}
