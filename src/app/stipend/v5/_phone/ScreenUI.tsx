import { MARK, WORDMARK } from "./brand";

/**
 * The phone's screen, laid out at the size of an iPhone's display in CSS px (402 x 874) and drawn at three times
 * that (CSS zoom) so it stays sharp when the camera is inches from the glass. Static markup only: ui.ts moves it.
 */

const Paths = ({ paths }: { paths: readonly string[] }) => (
  <>
    {paths.map((d, i) => (
      <path key={i} d={d} />
    ))}
  </>
);

const K = () => (
  <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">
    <path d="M3 2h3.4v6.6L12.6 2H17l-6.4 6.9L17.4 18h-4.3L8.3 11.4 6.4 13.4V18H3z" />
  </svg>
);

const Lock = ({ w = 9, h = 12 }: { w?: number; h?: number }) => (
  <svg width={w} height={h} viewBox="0 0 9 12" aria-hidden="true">
    <path d="M1.5 5V3.6a3 3 0 0 1 6 0V5h.3c.66 0 1.2.54 1.2 1.2v4.6c0 .66-.54 1.2-1.2 1.2H1.2C.54 12 0 11.46 0 10.8V6.2C0 5.54.54 5 1.2 5h.3zm1.4 0h3.2V3.6a1.6 1.6 0 0 0-3.2 0V5z" />
  </svg>
);

const Check = ({ size = 20, w = 2.6 }: { size?: number; w?: number }) => (
  <svg width={size} height={size} viewBox="0 0 18 18" aria-hidden="true">
    <path
      d="M3.5 9.4l3.6 3.6 7.4-8"
      fill="none"
      stroke="currentColor"
      strokeWidth={w}
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

function StatusBar() {
  return (
    <div className="ps-sb">
      <div className="ps-time">9:41</div>
      <div className="ps-icons">
        <svg width="19" height="12" viewBox="0 0 19 12">
          <rect x="0" y="8" width="3.2" height="4" rx="1" />
          <rect x="5" y="5.6" width="3.2" height="6.4" rx="1" />
          <rect x="10" y="3" width="3.2" height="9" rx="1" />
          <rect x="15" y="0" width="3.2" height="12" rx="1" />
        </svg>
        <svg width="17" height="12" viewBox="0 0 17 12">
          <path d="M8.5 2.3c2.4 0 4.6.9 6.3 2.5.15.14.38.14.52-.01l1.18-1.2a.37.37 0 0 0 0-.53C14.4 1.1 11.6 0 8.5 0S2.6 1.1.5 3.06a.37.37 0 0 0 0 .53l1.18 1.2c.14.15.37.15.52.01C3.9 3.2 6.1 2.3 8.5 2.3zm0 3.8c1.3 0 2.6.5 3.6 1.4.15.14.38.13.52-.01l1.18-1.2a.37.37 0 0 0-.01-.53A7.66 7.66 0 0 0 8.5 3.8c-2 0-3.8.75-5.3 1.96a.37.37 0 0 0-.01.53l1.18 1.2c.14.14.37.15.52.01 1-.9 2.3-1.4 3.6-1.4zm2.37 2.6a.36.36 0 0 0-.01-.53A3.56 3.56 0 0 0 8.5 7.3c-.9 0-1.7.33-2.36.87a.36.36 0 0 0-.01.53l2.1 2.13c.15.15.39.15.54 0z" />
        </svg>
        <svg width="27" height="13" viewBox="0 0 27 13">
          <rect x=".5" y=".5" width="23" height="12" rx="3.8" fill="none" stroke="currentColor" strokeOpacity=".38" />
          <rect x="2" y="2" width="20" height="9" rx="2.4" />
          <path d="M25 4.4v4.2c.8-.3 1.4-1.1 1.4-2.1s-.6-1.8-1.4-2.1z" fillOpacity=".45" />
        </svg>
      </div>
    </div>
  );
}

/** $1,440.00 as rolling digit slots: $ d , d d d . d d (slot k holds the 10^(5-k) cents place). */
function Amount() {
  const slot = (k: number) => (
    <span className="ps-slot" data-s={k}>
      <span className="ps-dg" data-d="a">
        0
      </span>
      <span className="ps-dg" data-d="b">
        0
      </span>
    </span>
  );
  return (
    <div className="ps-amount">
      <span className="ps-ch">$</span>
      {slot(0)}
      <span className="ps-ch" data-c="comma">
        ,
      </span>
      {slot(1)}
      {slot(2)}
      {slot(3)}
      <span className="ps-ch">.</span>
      {slot(4)}
      {slot(5)}
    </div>
  );
}

function Sheet({ paid }: { paid: boolean }) {
  return (
    <div className="ps-sheet" data-sheet={paid ? "b" : "a"}>
      <div className="ps-grab" />
      <div className="ps-head">
        <svg className="ps-wm" viewBox={WORDMARK.viewBox} aria-hidden="true">
          <Paths paths={WORDMARK.paths} />
        </svg>
        <div className="ps-close">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M1.5 1.5l9 9M10.5 1.5l-9 9" />
          </svg>
        </div>
      </div>
      <div className="ps-label" data-l="pay">
        Pay Kestrel Learning
      </div>
      <div className="ps-label" data-l="left">
        Left to pay
      </div>
      <Amount />
      <div className="ps-item">Math tutoring · 12 sessions · Maya Okafor</div>

      <div className="ps-bd" data-b="0" style={{ top: 262 }}>
        <span className="l">Kestrel Learning</span>
        <span className="v">$1,440.00</span>
      </div>
      <div className="ps-bd" data-b="1" style={{ top: 296 }}>
        <span className="l">Scholarship covers</span>
        <span className="v">−$1,440.00</span>
      </div>
      <div className="ps-bd-div" data-b="2" style={{ top: 338 }} />
      <div className="ps-bd-you" data-b="3" style={{ top: 346 }}>
        <span className="l">You pay</span>
        <span className="v">$0.00</span>
      </div>

      <div className="ps-fund">
        <div className="ps-f-search">
          <div className="t">Finding Maya’s scholarship</div>
          <div className="s">Checking approved funds for Kestrel Learning</div>
        </div>
        <div className="ps-f-found">
          <div className="ps-f-row">
            <div className="ps-f-mono">N</div>
            <div>
              <div className="ps-f-name">Northgate Scholarship Fund</div>
              <div className="ps-f-sub">Maya Okafor · 2027 award</div>
            </div>
          </div>
          <div className="ps-f-div" />
          <div className="ps-f-bal">
            <span className="l">Available</span>
            <span className="v" data-bal>
              $0.00
            </span>
          </div>
        </div>
        <div className="ps-f-scan" />
      </div>

      <div className="ps-btn" data-btn>
        <div className="ps-btn-bg" />
        <div className="ps-lab" data-lab="confirm">
          Confirm
        </div>
        {paid ? (
          <>
            <div className="ps-lab" data-lab="paid">
              <Check />
              Paid
            </div>
            <div className="ps-lab" data-lab="done">
              Done
            </div>
          </>
        ) : null}
      </div>
      <div className="ps-fine">Northgate pays Kestrel Learning directly.</div>

      {paid ? (
        <>
          <svg className="ps-p-check" viewBox="0 0 46 46" aria-hidden="true">
            <circle cx="23" cy="23" r="23" />
            <path
              d="M13.5 23.6l6.4 6.4 12.6-13.6"
              fill="none"
              strokeWidth="3.6"
              strokeLinecap="round"
              strokeLinejoin="round"
              pathLength={1}
              strokeDasharray="1"
              strokeDashoffset="1"
            />
          </svg>
          <div className="ps-p-head">You paid nothing.</div>
          <div className="ps-p-sub">
            Paid in full by
            <br />
            Northgate Scholarship Fund.
          </div>
          <div className="ps-p-rec">
            <div className="r">
              <span className="l">Receipt</span>
              <span className="v">STP-58213 · Jan 14, 2027</span>
            </div>
            <div className="r">
              <span className="l">Invoice</span>
              <span className="v">INV-2041 · $1,440.00</span>
            </div>
          </div>
          <div className="ps-p-biz">
            <div className="ps-klogo">
              <K />
            </div>
            <div>
              <div className="t1">Confirmed by Kestrel Learning</div>
              <div className="t2">Maya starts Tue, Jan 19 at 4:00 pm</div>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

export function ScreenUI() {
  return (
    <div className="ps-ui">
      <div className="ps-layer" data-layer="a">
        <div className="ps-layer ps-page">
          <StatusBar />
          <div className="ps-url">
            <Lock />
            kestrellearning.com
          </div>
          <div className="ps-biz">
            <div className="ps-klogo">
              <K />
            </div>
            <div className="ps-bizname">Kestrel Learning</div>
            <div className="ps-secure">
              <Lock w={10} h={13} />
              Secure checkout
            </div>
          </div>
          <div className="ps-hair" style={{ top: 150 }} />
          <div className="ps-co-title">Checkout</div>
          <div className="ps-co-steps">Maya’s spring sessions</div>
          <div className="ps-order">
            <div className="ps-o-item">Math tutoring · 12 sessions</div>
            <div className="ps-o-sub">Student: Maya Okafor</div>
            <div className="ps-o-sub2">Tue &amp; Thu, 4:00 pm · from Jan 19</div>
            <div className="ps-o-line">
              <span>12 × $120.00</span>
              <b>$1,440.00</b>
            </div>
          </div>
          <div className="ps-total">
            <div className="ps-t-label">Total due</div>
            <div className="ps-t-amt">$1,440.00</div>
            <div className="ps-t-note">Includes all materials and progress reports.</div>
          </div>
          <div className="ps-pay-q">How would you like to pay?</div>
          <div className="ps-pay" data-pay>
            <svg viewBox={MARK.viewBox} aria-hidden="true">
              <Paths paths={MARK.paths} />
            </svg>
            Pay with scholarship
          </div>
          <div className="ps-pay-alt">Other payment options</div>
          <div className="ps-pay-legal">Kestrel Learning accepts ECCA scholarships through Stipend.</div>
          <div className="ps-home" />
        </div>
        <div className="ps-layer ps-dim" data-dim />
        <Sheet paid={false} />
      </div>

      <div className="ps-layer ps-paid" data-layer="b">
        <StatusBar />
        <Sheet paid />
        <div className="ps-home" />
      </div>

      <div className="ps-island" />
      <div className="ps-glare" />
    </div>
  );
}
