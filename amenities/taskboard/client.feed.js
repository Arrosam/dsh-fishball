/**
 * The board feed: the one board as the page holds it, read once and then followed on core's page stream
 * (or the row's own SSE route without it), shared by every mounted tab and header entry.
 * A package-local chunk of fishball-taskboard's client; client.js composes its `part`.
 */
window.__ModuleLoader__.load({
  id: 'fishball-taskboard',
  chunk: 'client.feed.js',
  factory() {
    function part({ React, BOARD, url, request }) {
      /** The browser's IANA zone, sent on each read so the board's day is the owner's (§6). */
      const zonePath = (path) => {
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
        return zone ? path + BOARD.zoneQuery + encodeURIComponent(zone) : path
      }

      // A frame that is not a board keeps the last good one, so the tab never draws a broken board.
      const isBoard = (value) => value !== null && typeof value === 'object' && Array.isArray(value.tasks) && Array.isArray(value.memos)

      // What the feed holds with no subscriber: nothing of an earlier subscription's board survives it.
      const FEED_START = Object.freeze({ board: undefined, lost: false, closed: false, unavailable: false })
      /**
       * The one board as the page holds it: `{board, lost, closed, unavailable}`, shared by every
       * mounted tab and header entry, and held only while one is mounted.
       *
       * Opening reads the board once (GET with the owner's zone: that read is what stores the zone, and it
       * draws the board before a first frame), then follows it. On the Fishball page the board is a topic
       * of core's one page stream (`BOARD.pageStream`): a browser holds at most 6 HTTP/1.1 connections per
       * host, shared by every tab, and DSH's own calls queue behind open streams, so an amenity adds a
       * topic, never a connection (the user, 2026-11-21). When that service is absent, the row's own SSE
       * route is opened instead; EventSource retries by itself and a valid frame clears `lost`.
       */
      function createFeed(ctx) {
        let state = FEED_START
        const listeners = new Set()
        let leave
        const set = (next) => { state = { ...state, ...next }; listeners.forEach((listener) => listener()) }
        // `false` refuses the frame on the page connection, so its health does not clear the tab's notice.
        const take = (board) => {
          if (!isBoard(board)) return false
          set({ board, lost: false, closed: false, unavailable: false })
          return true
        }
        function ownSource(takeFrame) {
          const source = new EventSource(url(zonePath(BOARD.route.events)), { withCredentials: true })
          source.onmessage = (event) => { try { takeFrame(JSON.parse(event.data)) } catch { set({ lost: true }) } }
          source.onerror = () => set({ lost: true, closed: source.readyState === EventSource.CLOSED })
          return () => source.close()
        }
        // The frame names the manager beside the board; it wins over the board's own copy.
        const pageBoard = (frame) => (isBoard(frame?.board) && frame.managerSessionId !== undefined ? { ...frame.board, managerSessionId: frame.managerSessionId } : frame?.board)
        function open() {
          const abort = new AbortController()
          // What this subscription hears is dropped once it is left: a sink may still deliver after its
          // unsubscribe, and nothing of a left subscription may reach the next one.
          const own = (handle) => (value) => !abort.signal.aborted && handle(value)
          // Only a frame of this subscription supersedes its opening read: the read is then older news. A
          // board left from an earlier subscription never does (it may be another manager's, or the core
          // may have gone: the read's answer, a 503 included, is what the tab shows).
          let framed = false
          const takeFrame = own((board) => {
            const taken = take(board)
            framed ||= taken
            return taken
          })
          void request(zonePath(BOARD.route.board), undefined, abort.signal).then(own(({ body }) => {
            if (framed || take(body)) return
            set({ unavailable: body?.code === BOARD.code.unavailable })
          }))
          const shared = ctx.get(BOARD.pageStream.client)
          const leaveSource = typeof shared?.subscribe === 'function'
            ? shared.subscribe(BOARD.pageStream.topic, {
              frame: (frame) => takeFrame(pageBoard(frame)),
              health: own((word) => set({ lost: word !== BOARD.health.live, closed: word === BOARD.health.closed })),
            })
            : ownSource(takeFrame)
          return () => { abort.abort(); leaveSource?.() }
        }
        return {
          get: () => state,
          subscribe(listener) {
            listeners.add(listener)
            leave ??= open()
            return () => {
              listeners.delete(listener)
              if (listeners.size > 0) return
              leave?.()
              leave = undefined
              // The last subscriber gone, the snapshot goes too (§4: the board is drawn only on the
              // manager's conversation, and the next mount may be another one, or the manager may change).
              state = FEED_START
            }
          },
        }
      }

      const useFeed = (feed) => React.useSyncExternalStore(feed.subscribe, feed.get)
      return { createFeed, useFeed }
    }
    return { part }
  },
})
