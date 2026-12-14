# How Bots manages context

[En español](context.es.md)

Bots gives each bot one persistent chat, so a conversation can run for months without the user starting
over. Keeping that chat alive is the point — and the cost. The model remembers nothing on its own:
every step resends the whole session, not just the newest message. A long bot chat can reach 600k
tokens, and without housekeeping every turn pays for all of it again.

## Why context is the bill

- **Nothing carries over between steps.** What a bot "knows" inside its chat is only the transcript the
  host sends with each request. There is no memory on the model side, so a bigger transcript means a
  bigger request, every single time.
- **On the OpenCode Go plan, repetition spends quota.** Resending the same history turn after turn is
  not a rounding error: a 600k-token session re-bills most of that history on every message, and the
  spend grows with the chat instead of with the work actually done.
- **The prompt cache is the discount for what does not change.** When the start of the prompt stays the
  same from one request to the next, the provider can reuse it instead of processing it from scratch.
  Most rules below exist to protect that discount: shrink the transcript before it grows without
  bound, and keep the stable part of the prompt stable.

Compaction (summarising the older turns) is the main tool; the rest of this page is when it runs, what
happens when it fails, and how Bots keeps side work out of the persistent chat in the first place.

## Compaction

Compaction asks the host to fold the older part of a session into a summary, so the bot keeps room to
work without losing the thread. The bot's memory files are not deleted by compacting; the transcript
is what shrinks.

### When it runs

The size threshold is the smaller of two numbers: `threshold = min(fixed cap, 50% of the model window)`.

- **The fixed cap** is a setting: **200k tokens by default**, adjustable to 100k, 150k or 300k. There
  is also a **"model window"** setting, which sets the cap itself to 50% of the window — the same half
  the threshold would take anyway, with no fixed number on top.
- **Half the window** is a hard ceiling for known windows: with a 256k window the threshold is 128k
  even if the cap allows 200k, because the upper half stays free as working room.
- **With no known window**, the fixed cap decides on its own. Bots does not invent a window size to
  fill the gap; the panel shows the size as unknown rather than guessing (see the changelog).

Two more triggers sit beside the threshold:

- **An idle chat compacts early.** A chat resting 50 minutes with 100k tokens or more is compacted
  before the prompt cache expires, so the compaction request itself can still reuse the cached prefix
  instead of paying full price just to shrink the session.
- **Only one compaction runs at a time.** A second trigger does not start a parallel compaction;
  summaries pile up neither in cost nor in races over the same session.

### When compaction fails

A failed compaction is never silent:

- **Retries.** Bots tries again after 60 seconds, then after 5 minutes, then after 15 minutes.
- **A visible error.** Failures show in the bot's panel, so the user can tell that the chat is not
  being compacted and why.
- **A way out.** If the session does not shrink after compacting, or compaction fails three times, the
  panel suggests starting a new conversation with a handoff — open work, recent facts and your last
  three requests (word for word) carry over, and the new session starts small instead of looping on a
  transcript that will not shrink.

## A stable prompt, learned facts on hold

What a bot learns during a chat is already in that chat's transcript, so the bot sees it on the next
step without help. Promoting a freshly learned fact into the system prompt right away would add
nothing the session does not already have — but it would change the stable prefix and forfeit the
prompt cache on the following turn.

So learned facts wait for a moment when the prompt changes anyway: when the session has rested for
10 minutes, or right after a compaction (where the summarised transcript may have dropped the exact
wording, and the learned fact now belongs in the prompt).

Changes the user makes are different: instructions, model and permissions apply **immediately**,
mid-conversation if needed. The user asked for them just now — a permission change in particular
cannot wait ten minutes — so Bots pays the one uncached turn that changing the prefix costs.

## Bot-to-bot conversations

When one bot asks another (`bots_ask`), the question is sent asking for a brief answer, and the reply
that comes back is trimmed to **4,000 characters** by default (the `context.teamReplyMax` preference,
500 to 20,000).

The cap is on the way back and for a reason: a long reply lands in the asking bot's persistent chat
and is resent on every later turn, so its cost compounds. Trimming the return keeps a helpful answer
from becoming a permanent tax on the asker's transcript, while the setting leaves room for questions
that genuinely need a longer answer.

## Routines run outside the chat

New routines run in a subagent by default — an ephemeral session outside the bot's chat — instead of
posting their turns into the persistent transcript. Scheduled work produces logs, tool output and
bookkeeping the bot rarely needs to reread; keeping it out means the chat only carries the
conversation, and the routine's noise is not resent (and re-billed) on every later turn. A routine can
still be set to run in the bot's own chat when its work really belongs to the conversation, and
routines created before this option keep running where they always ran.

## Noticing compaction by the host

The host can compact a session on its own, outside Bots. Bots notices by watching the session's size:
it tracks the peak usage, and a fall to **below 60% of that peak** is read as a host compaction, with
the peak reset to the current size. That keeps later threshold and idle checks working from the size
the session actually has — and keeps a host compaction from looking like a Bots compaction that failed
to shrink anything. It is a heuristic read from usage numbers, not an event the host announces.
