/**
 * Stands in for HeroUI's popover in the Activity bundle: the cassette uses it for
 * one thing, showing a long name, which is not worth HeroUI and Tailwind here.
 */
import React, { createContext, useContext, useState } from "react";

const Open = createContext({ open: false, toggle: () => {} });

export function Popover({ children }: { children: React.ReactNode; placement?: string }) {
    const [open, setOpen] = useState(false);
    return <Open.Provider value={{ open, toggle: () => setOpen(!open) }}>{children}</Open.Provider>;
}

export function PopoverTrigger({ children }: { children: React.ReactElement<{ onClick?: () => void; "aria-expanded"?: boolean }> }) {
    const { open, toggle } = useContext(Open);
    return React.cloneElement(children, { onClick: toggle, "aria-expanded": open });
}

export function PopoverContent({ children }: { children: React.ReactNode }) {
    return useContext(Open).open ? <div className="cassette-full">{children}</div> : null;
}
