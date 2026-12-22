"use client";
import { useEffect } from "react";
import { Adrift } from "@/site/Adrift";

export default function Failed({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => { console.error(error); }, [error]);
  return (
    <Adrift title="Something came loose." text="This page ran into an error. Treasuries live in their contracts and not on this site, so nothing happened to the money.">
      <button className="btn" onClick={retry}>Try again</button>
    </Adrift>
  );
}
