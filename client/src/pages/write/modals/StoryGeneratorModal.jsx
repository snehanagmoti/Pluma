import React from "react";
import { MdAutoFixHigh } from "react-icons/md";

// Generates a multi-chapter first draft from a prompt.
export default function StoryGeneratorModal({ isGeneratingStory, setShowStoryModal, handleGenerateStory, storyForm, setStoryForm }) {
  return (
    <div className="modalOverlay" onClick={() => !isGeneratingStory && setShowStoryModal(false)}>
      <div className="modalContent" style={{ maxWidth: '500px' }} onClick={e => e.stopPropagation()}>
        {isGeneratingStory ? (
          <div className="generatingState">
            <div className="spinner" style={{ margin: '0 auto 20px', width: '40px', height: '40px', border: '4px solid var(--border-light)', borderTop: '4px solid var(--accent-pink)', borderRadius: '50%', animation: 'spin 1s linear infinite' }}></div>
            <h2 style={{ textAlign: 'center' }}>Writing your masterpiece...</h2>
            <p style={{ textAlign: 'center', color: 'var(--text-muted)' }}>This may take 2-3 minutes for long stories. Do not close this window.</p>
          </div>
        ) : (
          <>
            <h2 className="modalTitle"><MdAutoFixHigh /> Generate Story Wizard</h2>
            <form className="modalForm" onSubmit={handleGenerateStory}>
              <div className="formGroup">
                <label>Story Prompt</label>
                <textarea
                  placeholder="e.g. A cyberpunk detective investigates a rogue AI in Neo Tokyo..."
                  rows={4}
                  value={storyForm.prompt}
                  onChange={(e) => setStoryForm({ ...storyForm, prompt: e.target.value })}
                  className="modalInput"
                  required
                />
              </div>
              <div style={{ display: 'flex', gap: '15px' }}>
                <div className="formGroup" style={{ flex: 1 }}>
                  <label>Chapters</label>
                  <input
                    type="number" min={1} max={10}
                    value={storyForm.chaptersCount}
                    onChange={(e) => setStoryForm({ ...storyForm, chaptersCount: Number(e.target.value) })}
                    className="modalInput"
                  />
                </div>
                <div className="formGroup" style={{ flex: 1 }}>
                  <label>Words per Chapter</label>
                  <input
                    type="number" step={100} min={100} max={2000}
                    value={storyForm.wordLimit}
                    onChange={(e) => setStoryForm({ ...storyForm, wordLimit: Number(e.target.value) })}
                    className="modalInput"
                  />
                </div>
              </div>
              <div style={{ display: 'flex', gap: '15px' }}>
                <div className="formGroup" style={{ flex: 1 }}>
                  <label>Language</label>
                  <select
                    value={storyForm.language}
                    onChange={(e) => setStoryForm({ ...storyForm, language: e.target.value })}
                    className="modalInput"
                  >
                    <option value="English">English</option>
                    <option value="Spanish">Spanish</option>
                    <option value="French">French</option>
                    <option value="Japanese">Japanese</option>
                    <option value="German">German</option>
                  </select>
                </div>
                <div className="formGroup" style={{ flex: 1 }}>
                  <label>Tone</label>
                  <select
                    value={storyForm.tone}
                    onChange={(e) => setStoryForm({ ...storyForm, tone: e.target.value })}
                    className="modalInput"
                  >
                    <option value="Creative">Creative</option>
                    <option value="Dark & Gritty">Dark & Gritty</option>
                    <option value="Lighthearted">Lighthearted</option>
                    <option value="Epic Fantasy">Epic Fantasy</option>
                    <option value="Romantic">Romantic</option>
                    <option value="Sci-Fi Technical">Sci-Fi Technical</option>
                  </select>
                </div>
              </div>
              <div className="formGroup" style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '10px' }}>
                <input
                  type="checkbox"
                  id="mediaCheck"
                  checked={storyForm.includeMedia}
                  onChange={(e) => setStoryForm({ ...storyForm, includeMedia: e.target.checked })}
                />
                <label htmlFor="mediaCheck" style={{ margin: 0 }}>Include generated media placeholders</label>
              </div>
              <button type="submit" className="modalSubmitBtn" style={{ marginTop: '15px' }}>Generate Story</button>
              <button type="button" className="modalDismissBtn" onClick={() => setShowStoryModal(false)}>Cancel</button>
            </form>
          </>
        )}
      </div>
    </div>
  );
}
