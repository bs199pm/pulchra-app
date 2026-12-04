# Application tooltip behavior

`HlmTooltip` and the Helm sidebar buttons use `HlmTooltipBehavior`. It is adapted
from the installed `@spartan-ng/brain` 1.3.2 tooltip directive and position map
(MIT, https://github.com/spartan-ng/spartan). Content, default options, grouping,
position resolution and animation helpers still come from Spartan.

Spartan's directive keeps a tooltip open while its panel is hovered and has no
public dismissal method. This local adaptation gives panel hover a 1000 ms
deadline without patching `node_modules`, accessing private dependency fields,
or sending synthetic dismissal events. Returning to the trigger cancels the
deadline. Closing disables pointer interception immediately, before the exit
animation completes. Keyboard focus, Escape, hover delays and placement remain
the same.

When upgrading Spartan, compare the upstream directive with this adaptation.
Regression coverage lives in `src/shared/components/tooltip/tooltip-behavior.spec.ts`.
