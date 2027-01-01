# Build a mix

A mix is your own set of tracks in your order, joined like a DJ set. Beat matching needs the DJ analyser from the [setup](setup.md), and is for non-commercial use only.

## 1. Pick tracks

On **Listen → Mix**, search and press **Add** on each track. They collect in **your mix**. You can filter by genre, tempo and key, start from **Genre radio**, or **Paste or import a tracklist**.

Tempo and key appear once a track has been listened to.

Point at a song to see all of its genres. On a phone or headset, open the menu at the end of its row. The genres come from the tags in your music files, as Jellyfin reads them.

### Make a mix from one song

Open the menu at the end of a song's row and choose **Make a mix from this song**. About 30 minutes of related tracks go into your mix, starting with that song, and **Review & record** opens so you can hear the joins and change anything. Nothing is recorded until you press the record button. If you already had tracks there, **Undo** brings them back.

Related means artists that [ListenBrainz](https://listenbrainz.org) listeners play alongside that one, and genres your library shares with the song. The order follows key, tempo and loudness. A song with no tags still gets a mix, chosen mostly by tempo and year, so expect it to wander.

![Build a mix](/screens/build-mix.png)

## 2. Review it

Press **Review & record**. Choose how tracks join:

| Choice | What it does |
| --- | --- |
| **DJ mix** | cuts intros and outros and switches on a phrase, beats matched |
| **Matched fades** | whole tracks, tempos matched, faded into each other |
| **Crossfade** | plain fades |
| **Straight cuts** | one after another |

If some tracks have not been listened to yet, press **Listen now and update the plan**. Between each pair of tracks is the join: a mark and a play button.

| Mark | Meaning |
| --- | --- |
| green tick | a good join |
| sliders | made to work: a shorter blend, an echo out or a clean cut |
| music note | one track's key was moved a semitone to stop a clash |
| warning triangle | still rough; it will play, listen first |

Press a mark for the reasons, or to undo a key shift. The station fixes a clashing join by itself. If an order you chose cannot work, it moves a track and marks it with up-and-down arrows; press that to put it back. Pinned tracks, and the song a mix was made from, stay put. Drag a track's handle to move it, or use the arrow keys.

Keys and tempo never keep a track out, because a straight cut always plays. Only a track whose file cannot be read is refused, with the reason.

![The review screen](/screens/review.png)

### See the match, not just hear it

**Hear this join** plays the handover and draws it: the outgoing track's waveform in blue above the line, the incoming one in orange below it, both on one timeline. The ticks are each track's beats and the tall ones its bars, so you can see whether they line up while you listen. The white lines show each level, the yellow one where the bass changes hands, and the playhead follows along; drag on the picture to replay any moment.

![Two waveforms with their beats lined up across a join](/screens/hear-join.png)

## 3. Record the tape

Press **Record and get link**, choose how long the link should last, and press **Record and get link** again.

![Choosing the link lifetime](/screens/make-link.png)

The dialog shows each stage as it happens. Tick **Add visualizations** and you can watch the video being made: the latest frame is on screen, and a strip of earlier frames stays below it to look back through.

<video src="/clips/recording.mp4" poster="/screens/baking.png" controls autoplay muted loop playsinline preload="metadata" style="width: 100%" aria-label="A mix being recorded with its visuals on screen"></video>

When it is ready, copy the link into the video player. A tape's order cannot change: editing it makes a new tape with a new link.

![The finished link](/screens/link.png)

More detail: [DJ sets](../dj-sets.md) and [Your mix](../listen-mix-cart.md).
