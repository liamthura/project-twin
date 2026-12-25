import { useState } from "react";
import { InfoIcon } from "@phosphor-icons/react";

import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { InfoDialog } from "@/components/ui/info-dialog";

export function InfoButton({ info, title }) {
  const [open, setOpen] = useState(false);
  if (!info) return null;

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        data-slot="info-button"
        className="tap-target h-6 w-6 shrink-0 text-muted-foreground hover:text-foreground"
        aria-label={title ? `About ${title}` : "About this section"}
        onClick={() => setOpen(true)}
      >
        <InfoIcon size={16} weight="regular" aria-hidden="true" />
      </Button>
      <InfoDialog
        open={open}
        onOpenChange={setOpen}
        title={title ?? "About this section"}
        description={info.overview}
      >
        <p className="font-medium text-foreground">Tips for filling this section:</p>
        <ul className="space-y-2 text-muted-foreground">
          {(info.tips || []).map((tip, i) => (
            <li key={i} className="flex gap-2">
              <span className="text-primary">•</span>
              <span>{tip}</span>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button onClick={() => setOpen(false)}>Got it</Button>
        </DialogFooter>
      </InfoDialog>
    </>
  );
}
