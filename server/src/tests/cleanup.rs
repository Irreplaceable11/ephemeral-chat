use super::*;

impl Fixture {
    fn assert_removed(&self) {
        assert!(self.tx.is_closed());
        let registry = self.app.registry.lock().unwrap();
        assert!(registry.rooms.is_empty());
        assert!(registry.invitations.is_empty());
        assert!(registry.tickets.is_empty());
        assert!(self.app.waiting.0.lock().unwrap().is_empty());
    }

    async fn destroy(&self, client: &Client) {
        self.tx
            .send(Command::Control(client.id, Some(Request::Destroy {})))
            .await
            .unwrap();
    }
}

#[tokio::test(start_paused = true)]
async fn abandoned_invites_release_the_ticket_and_waiting_slot() {
    for bound in [false, true] {
        let f = Fixture::new().await;
        assert_eq!(f.app.waiting.0.lock().unwrap().len(), 1);
        let deadline = if bound {
            let mut creator = f.bind().await;
            creator.event("BOUND").await;
            f.leave(&creator).await;
            assert_eq!(f.join(7).await.err(), Some("BUSY"));
            Duration::from_secs(180)
        } else {
            assert_eq!(f.app.registry.lock().unwrap().tickets.len(), 1);
            TTL
        };
        advance(deadline - Duration::from_millis(1)).await;
        assert_eq!(f.invite_status().await, StatusCode::OK);
        advance(Duration::from_millis(1)).await;
        assert_eq!(f.invite_status().await, StatusCode::GONE);
        f.assert_removed();
    }
}

#[tokio::test(start_paused = true)]
async fn destroy_discards_queued_work_and_frees_its_budget() {
    let f = Fixture::new().await;
    let mut a = f.bind().await;
    let bound = a.event("BOUND").await;
    let mut b = f.join(7).await.unwrap();
    let paired = b.event("PAIRED").await;
    a.event("PAIRED").await;
    let budget = f.app.budget.available_permits();
    // On this single-threaded runtime all three commands fit before the
    // receiver runs. No payload queued behind destruction may reach a peer.
    f.destroy(&a).await;
    f.binary(&a, 1, 32768).await;
    f.binary(&b, 1, 32768).await;
    assert_eq!(f.app.budget.available_permits(), budget - 65536);
    for client in [&mut a, &mut b] {
        assert_eq!(client.event("ENDED").await["reason"], "manual");
        assert!(client.output.recv().await.is_none());
    }
    f.assert_removed();
    assert_eq!(f.app.budget.available_permits(), budget);
    assert_eq!(f.invite_status().await, StatusCode::GONE);
    for data in [&bound, &paired] {
        assert_eq!(f.resume(data).await.err(), Some("GONE"));
    }
}

#[tokio::test(start_paused = true)]
async fn silent_pair_is_removed_without_a_triggering_request() {
    let f = Fixture::new().await;
    let mut a = f.bind().await;
    let bound = a.event("BOUND").await;
    let mut b = f.join(7).await.unwrap();
    b.event("PAIRED").await;
    a.event("PAIRED").await;
    // Neither peer sends a close frame or answers the heartbeat.
    advance(Duration::from_secs(30)).await;
    b.event("PEER_OFFLINE").await;
    advance(Duration::from_millis(299_999)).await;
    assert!(!f.tx.is_closed());
    tokio::time::timeout(Duration::from_millis(10), f.tx.closed())
        .await
        .unwrap();
    f.assert_removed();
    assert_eq!(f.resume(&bound).await.err(), Some("GONE"));
}

// Measure the real scheduler and cleanup tail, not the simulated wait.
// Keep timing observations out of normal pass/fail performance criteria.
#[tokio::test(start_paused = true)]
#[ignore = "local timing run, use --ignored --nocapture"]
async fn cleanup_latency() {
    const SAMPLES: usize = 30;
    const TAIL: Duration = Duration::from_millis(100);
    for reason in ["manual", "disconnect", "ttl"] {
        let mut times = Vec::new();
        for _ in 0..SAMPLES {
            let f = Fixture::new().await;
            let mut a = f.bind().await;
            a.event("BOUND").await;
            let mut b = f.join(7).await.unwrap();
            b.event("PAIRED").await;
            a.event("PAIRED").await;
            let paired_at = Instant::now();
            let start = match reason {
                "manual" => {
                    tokio::time::resume();
                    let now = Instant::now();
                    f.destroy(&a).await;
                    now
                }
                "disconnect" => {
                    f.leave(&a).await;
                    b.event("PEER_OFFLINE").await;
                    f.leave(&b).await;
                    tokio::task::yield_now().await;
                    let grace = Duration::from_secs(300);
                    advance(paired_at + grace - Instant::now() - TAIL).await;
                    tokio::time::resume();
                    paired_at + grace
                }
                _ => {
                    heartbeat_intervals(&f, &mut a, &mut b, 359).await;
                    // Advancing by fixed intervals alone accumulates rounded
                    // heartbeat wakeups. Target the original absolute expiry.
                    advance(paired_at + TTL - Instant::now() - TAIL).await;
                    tokio::time::resume();
                    paired_at + TTL
                }
            };
            if reason != "manual" {
                assert!(start > Instant::now());
                assert!(!f.tx.is_closed());
            }
            tokio::time::timeout(Duration::from_secs(3), f.tx.closed())
                .await
                .unwrap();
            f.assert_removed();
            let end = Instant::now();
            assert!(end >= start);
            times.push((end - start).as_micros());
            if reason != "disconnect" {
                assert_eq!(b.event("ENDED").await["reason"], reason);
            }
            tokio::time::pause();
        }
        times.sort_unstable();
        println!(
            "{reason} n={SAMPLES} us: median={} p95={} max={}",
            (times[SAMPLES / 2 - 1] + times[SAMPLES / 2]) / 2,
            times[(95 * SAMPLES).div_ceil(100) - 1],
            times[SAMPLES - 1]
        );
    }
}
