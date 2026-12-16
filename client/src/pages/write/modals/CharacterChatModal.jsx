import React from "react";
import { FaComments, FaUserFriends } from "react-icons/fa";
import { MdOutlineClose } from "react-icons/md";

// Interview a Story Bible character; answers can be inserted into the chapter.
export default function CharacterChatModal({ chatLoading, setShowCharacterChat, storyContext, chatCharacter, setChatCharacter, setChatHistory, chatMessagesRef, chatHistory, insertIntoActiveChapter, handleCharacterChat, chatInput, setChatInput, setShowContextPanel }) {
  return (
    <div className="modalOverlay" onClick={() => !chatLoading && setShowCharacterChat(false)}>
      <div className="modalContent characterChatModal" onClick={e => e.stopPropagation()}>
        <div className="characterChatHeader">
          <div>
            <h2 className="modalTitle"><FaComments /> Character Chat</h2>
            <p>Interview a character using the personality and lore saved in your Story Bible.</p>
          </div>
          <button className="characterChatClose" onClick={() => setShowCharacterChat(false)} aria-label="Close character chat">
            <MdOutlineClose />
          </button>
        </div>

        {(storyContext.characters || []).length > 0 ? (
          <>
            <label className="characterSelectLabel" htmlFor="chatCharacter">Speaking with</label>
            <select
              id="chatCharacter"
              className="modalInput characterSelect"
              value={chatCharacter}
              onChange={e => {
                setChatCharacter(e.target.value);
                setChatHistory([]);
              }}
            >
              <option value="" disabled>Select a character</option>
              {storyContext.characters.map((character, i) => (
                <option key={`${character.name}-${i}`} value={character.name}>{character.name}</option>
              ))}
            </select>

            <div ref={chatMessagesRef} className="characterChatMessages" aria-live="polite">
              {chatHistory.length === 0 ? (
                <div className="characterChatEmpty">
                  <FaComments />
                  <strong>Start the conversation</strong>
                  <span>Ask about motives, memories, relationships, or what they would do next.</span>
                </div>
              ) : chatHistory.map((message, i) => (
                <div key={`${message.role}-${i}`} className={`chatMessage chatMessage-${message.role}`}>
                  <span className="chatMessageRole">{message.role === "user" ? "You" : chatCharacter}</span>
                  <p>{message.content}</p>
                  {message.role === "character" && <button className="chatInsertBtn" onClick={() => insertIntoActiveChapter(`“${message.content}”`)}>Insert into story</button>}
                </div>
              ))}
              {chatLoading && (
                <div className="chatMessage chatMessage-character chatTyping">
                  <span></span><span></span><span></span>
                </div>
              )}
            </div>

            <form className="characterChatComposer" onSubmit={e => { e.preventDefault(); handleCharacterChat(); }}>
              <textarea
                className="modalInput"
                placeholder={chatCharacter ? `Ask ${chatCharacter} something...` : "Select a character first"}
                value={chatInput}
                onChange={e => setChatInput(e.target.value)}
                onKeyDown={e => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    handleCharacterChat();
                  }
                }}
                rows={2}
                disabled={!chatCharacter || chatLoading}
              />
              <button className="modalSubmitBtn" type="submit" disabled={!chatInput.trim() || !chatCharacter || chatLoading}>
                {chatLoading ? "Listening..." : "Send"}
              </button>
            </form>
          </>
        ) : (
          <div className="characterChatNoCharacters">
            <FaUserFriends />
            <h3>Add a character first</h3>
            <p>Character Chat needs at least one Story Bible character to build a voice and personality.</p>
            <button onClick={() => { setShowCharacterChat(false); setShowContextPanel(true); }}>Open Story Bible</button>
          </div>
        )}
      </div>
    </div>
  );
}
