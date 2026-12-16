import React from "react";
import { MdAutoAwesome } from "react-icons/md";

// The three-agent Writer's Room: interpret a rough idea, draft it, then polish it.
export default function WritersRoomModal({ writersRoomStep, setShowWritersRoom, writersRoomInput, setWritersRoomInput, handleWritersRoom, writersRoomResult, insertWritersRoomResult, setWritersRoomStep }) {
  return (
    <div className="modalOverlay" onClick={() => writersRoomStep === 0 && setShowWritersRoom(false)}>
      <div className="modalContent" style={{ maxWidth: '650px' }} onClick={e => e.stopPropagation()}>
        {writersRoomStep === 0 ? (
          <>
            <h2 className="modalTitle"><MdAutoAwesome /> Writer's Room</h2>
            <p className="writersRoomDesc">
              Describe what happens next in your story — in your own words, any way you want.
              Don't worry about grammar, tone, or style. Three AI agents will transform it into polished prose.
            </p>
            <textarea
              className="modalInput writersRoomTextarea"
              placeholder="e.g., so then the hero finds the old letter under the floorboards and realizes the villain is actually his father and he gets really angry and throws it into the fire but then regrets it"
              value={writersRoomInput}
              onChange={e => setWritersRoomInput(e.target.value)}
              rows={5}
            />
            <button className="modalSubmitBtn" onClick={handleWritersRoom} disabled={!writersRoomInput.trim()}>
              Send to Writer's Room
            </button>
            <button className="modalDismissBtn" onClick={() => setShowWritersRoom(false)}>Cancel</button>
          </>
        ) : writersRoomStep < 4 ? (
          <div className="writersRoomProgress">
            <h2 className="modalTitle"><MdAutoAwesome /> Writer's Room Working...</h2>
            <div className="agentSteps">
              <div className={`agentStep ${writersRoomStep >= 1 ? "active" : ""} ${writersRoomStep > 1 ? "done" : ""}`}>
                <div className="agentStepDot" />
                <div className="agentStepLabel">
                  <strong>Agent 1: Interpreter</strong>
                  <span>Parsing your idea into story beats...</span>
                </div>
              </div>
              <div className={`agentStep ${writersRoomStep >= 2 ? "active" : ""} ${writersRoomStep > 2 ? "done" : ""}`}>
                <div className="agentStepDot" />
                <div className="agentStepLabel">
                  <strong>Agent 2: Drafter</strong>
                  <span>Writing rich prose from the beats...</span>
                </div>
              </div>
              <div className={`agentStep ${writersRoomStep >= 3 ? "active" : ""}`}>
                <div className="agentStepDot" />
                <div className="agentStepLabel">
                  <strong>Agent 3: Critic</strong>
                  <span>Polishing and refining the draft...</span>
                </div>
              </div>
            </div>
          </div>
        ) : (
          <div className="writersRoomDone">
            <h2 className="modalTitle"><MdAutoAwesome /> Writer's Room — Complete!</h2>

            <div className="writersRoomSection">
              <h4 className="writersRoomSectionTitle">📋 Story Beats (Agent 1)</h4>
              <pre className="writersRoomBeats">{writersRoomResult.beats}</pre>
            </div>

            <div className="writersRoomSection">
              <h4 className="writersRoomSectionTitle">✨ Final Polished Text (Agent 3)</h4>
              <div className="writersRoomFinal">{writersRoomResult.final}</div>
            </div>

            <div className="aiResultActions" style={{ marginTop: '16px' }}>
              <button className="aiInsertBtn" onClick={insertWritersRoomResult}>Insert into Story</button>
              <button className="aiDismissBtn" onClick={() => { setShowWritersRoom(false); setWritersRoomStep(0); }}>Dismiss</button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
