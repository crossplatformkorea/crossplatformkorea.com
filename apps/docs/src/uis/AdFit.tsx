import React, { CSSProperties } from "react";
import { useEffect, useRef } from "react";

export default function AdFit({
  className = "adfit",
  style,
  unit,
  height,
  width,
}: {
  className?: string;
  style?: CSSProperties;
  unit: string;
  width: number;
  height: number;
}): JSX.Element {
  // A ref, not the class name: the page is built with the desktop slot, and React
  // keeps that class when it takes over on a phone.
  const slot = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const timeout = setTimeout(() => {
      let ins = document.createElement("ins");
      let scr = document.createElement("script");
      ins.className = "kakao_ad_area";
      // @ts-ignore
      ins.style = "display:none; width:100%;";
      // @ts-ignore
      scr.async = "true";
      scr.type = "text/javascript";
      scr.src = "//t1.daumcdn.net/kas/static/ba.min.js";
      ins.setAttribute("data-ad-width", width.toString());
      ins.setAttribute("data-ad-height", height.toString());
      ins.setAttribute("data-ad-unit", unit.toString());
      slot.current?.append(ins, scr);
    }, 100);

    return () => {
      clearTimeout(timeout);
    };
  }, []);

  return (
    <div style={style}>
      <div ref={slot} className={className}></div>
    </div>
  );
}
