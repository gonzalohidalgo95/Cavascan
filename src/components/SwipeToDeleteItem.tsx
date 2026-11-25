import { useEffect, useRef, useState, type ReactNode } from "react";
import { PackageX, Trash2 } from "lucide-react";

interface SwipeToDeleteItemProps {
  onDelete: () => void;
  onSwipeRight?: () => void;
  swipeRightLabel?: string;
  swipeRightReadyLabel?: string;
  swipeRightTone?: "amber" | "green";
  swipeRightIcon?: ReactNode;
  disabled?: boolean;
  itemLabel: string;
  className?: string;
  children: ReactNode;
}

const DELETE_THRESHOLD = -96;
const RIGHT_THRESHOLD = 88;

export default function SwipeToDeleteItem({
  onDelete,
  onSwipeRight,
  swipeRightLabel = "Deslizá para sin stock",
  swipeRightReadyLabel = "Soltar: Sin stock",
  swipeRightTone = "amber",
  swipeRightIcon,
  disabled = false,
  itemLabel,
  className = "",
  children,
}: SwipeToDeleteItemProps) {
  const [offsetX, setOffsetX] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);

  const startRef = useRef<{ x: number; y: number } | null>(null);
  const offsetRef = useRef(0);
  const isHorizontalRef = useRef(false);
  const wasDraggedRef = useRef(false);
  const onDeleteRef = useRef(onDelete);
  onDeleteRef.current = onDelete;
  const onSwipeRightRef = useRef(onSwipeRight);
  onSwipeRightRef.current = onSwipeRight;

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      const start = startRef.current;
      if (!start) return;

      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;

      if (!isHorizontalRef.current) {
        if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
        if (Math.abs(dy) >= Math.abs(dx) || (dx > 0 && !onSwipeRightRef.current)) {
          startRef.current = null;
          return;
        }
        isHorizontalRef.current = true;
        wasDraggedRef.current = true;
        setIsDragging(true);
      }

      const maxRight = onSwipeRightRef.current ? 200 : 0;
      const clamped = Math.max(-220, Math.min(maxRight, dx));
      offsetRef.current = clamped;
      setOffsetX(clamped);
    };

    const handlePointerEnd = () => {
      if (!startRef.current && !isHorizontalRef.current) return;
      startRef.current = null;

      if (!isHorizontalRef.current) {
        return;
      }

      isHorizontalRef.current = false;
      setIsDragging(false);

      if (offsetRef.current <= DELETE_THRESHOLD) {
        setIsRemoving(true);
        setOffsetX(-520);
        window.setTimeout(() => {
          onDeleteRef.current();
        }, 180);
      } else if (onSwipeRightRef.current && offsetRef.current >= RIGHT_THRESHOLD) {
        offsetRef.current = 0;
        setOffsetX(0);
        onSwipeRightRef.current();
      } else {
        offsetRef.current = 0;
        setOffsetX(0);
      }

      window.setTimeout(() => {
        wasDraggedRef.current = false;
      }, 60);
    };

    window.addEventListener("pointermove", handlePointerMove);
    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);

    return () => {
      window.removeEventListener("pointermove", handlePointerMove);
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
    };
  }, []);

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || isRemoving) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;

    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.closest("input") ||
        target.closest("select") ||
        target.closest("textarea"))
    ) {
      return;
    }

    wasDraggedRef.current = false;
    isHorizontalRef.current = false;
    offsetRef.current = 0;
    startRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (wasDraggedRef.current) {
      e.preventDefault();
      e.stopPropagation();
      wasDraggedRef.current = false;
    }
  };

  const showLeftReveal = offsetX < -4 || isRemoving;
  const readyToDelete = offsetX <= DELETE_THRESHOLD || isRemoving;

  const showRightReveal = Boolean(onSwipeRight) && offsetX > 4 && !isRemoving;
  const readyForRightAction = offsetX >= RIGHT_THRESHOLD;
  const rightBgClass =
    swipeRightTone === "green"
      ? readyForRightAction
        ? "bg-[#1E6B43]"
        : "bg-[#2C7A51]"
      : readyForRightAction
        ? "bg-[#B45309]"
        : "bg-[#C26A1B]";

  return (
    <div
      className={`relative overflow-hidden select-none ${className}`}
      style={{ touchAction: "pan-y" }}
      onPointerDown={handlePointerDown}
      onClickCapture={handleClickCapture}
      aria-label={`${itemLabel} — deslizá hacia la izquierda para borrar${
        onSwipeRight ? " o hacia la derecha para cambiar stock" : ""
      }`}
    >
      {showLeftReveal && (
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[#B91C1C] flex items-center justify-end px-5 text-white pointer-events-none"
        >
          <div className="flex items-center gap-2 text-xs font-semibold tracking-wide">
            <Trash2 className="w-4 h-4 shrink-0" />
            <span>{readyToDelete ? "Soltar para borrar" : "Deslizá para borrar"}</span>
          </div>
        </div>
      )}

      {showRightReveal && (
        <div
          aria-hidden="true"
          className={`absolute inset-0 ${rightBgClass} flex items-center justify-start px-5 text-white pointer-events-none transition-colors`}
        >
          <div className="flex items-center gap-2 text-xs font-semibold tracking-wide">
            {swipeRightIcon ?? <PackageX className="w-4 h-4 shrink-0" />}
            <span>
              {readyForRightAction ? swipeRightReadyLabel : swipeRightLabel}
            </span>
          </div>
        </div>
      )}

      <div
        className={`relative z-10 ${
          isDragging
            ? "transition-none"
            : "transition-transform duration-200 ease-out"
        }`}
        style={{
          transform: `translate3d(${offsetX}px, 0, 0)`,
        }}
      >
        {children}
      </div>
    </div>
  );
}
