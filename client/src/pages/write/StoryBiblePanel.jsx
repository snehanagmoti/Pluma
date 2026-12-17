import React, { useState } from "react";
import { FaBookOpen, FaComments, FaGlobeAmericas, FaMapMarkerAlt, FaUserFriends } from "react-icons/fa";
import { MdAccountTree, MdAutoAwesome, MdBrush, MdExplore } from "react-icons/md";

// The Story Bible: characters, places, factions, items, lore, world rules and
// style notes the AI reads with every writing request. Owns its own entry
// forms; the Story Bible itself lives in the editor so it autosaves with the book.
export default function StoryBiblePanel({ storyContext, setStoryContext, open, onToggle, onAutoExtract, onChatWith, aiLoading }) {
  const [newCharacter, setNewCharacter] = useState({ name: "", description: "", traits: "" });
  const [newWorldRule, setNewWorldRule] = useState("");
  const [newLocation, setNewLocation] = useState({ name: "", description: "", sensoryDetails: "", significance: "" });
  const [newFaction, setNewFaction] = useState({ name: "", description: "", members: "", goals: "" });
  const [newItem, setNewItem] = useState({ name: "", description: "", owner: "", significance: "" });
  const [newSnippet, setNewSnippet] = useState({ label: "", content: "", tags: "" });

  // ── Story Context (RAG) Handlers ──
  const handleAddCharacter = () => {
    if (!newCharacter.name.trim()) return;
    const char = {
      name: newCharacter.name.trim(),
      description: newCharacter.description.trim(),
      traits: newCharacter.traits.split(",").map(t => t.trim()).filter(Boolean),
    };
    setStoryContext(prev => ({
      ...prev,
      characters: [...prev.characters, char],
    }));
    setNewCharacter({ name: "", description: "", traits: "" });
  };

  const handleRemoveCharacter = (idx) => {
    setStoryContext(prev => ({
      ...prev,
      characters: prev.characters.filter((_, i) => i !== idx),
    }));
  };

  const handleAddWorldRule = () => {
    if (!newWorldRule.trim()) return;
    setStoryContext(prev => ({
      ...prev,
      worldRules: [...prev.worldRules, newWorldRule.trim()],
    }));
    setNewWorldRule("");
  };

  const handleRemoveWorldRule = (idx) => {
    setStoryContext(prev => ({
      ...prev,
      worldRules: prev.worldRules.filter((_, i) => i !== idx),
    }));
  };

  const handleAddLocation = () => {
    if (!newLocation.name.trim()) return;
    setStoryContext(prev => ({
      ...prev,
      locations: [...(prev.locations || []), {
        name: newLocation.name.trim(),
        description: newLocation.description.trim(),
        sensoryDetails: newLocation.sensoryDetails.trim(),
        significance: newLocation.significance.trim(),
      }],
    }));
    setNewLocation({ name: "", description: "", sensoryDetails: "", significance: "" });
  };

  const handleRemoveLocation = (idx) => {
    setStoryContext(prev => ({
      ...prev,
      locations: (prev.locations || []).filter((_, i) => i !== idx),
    }));
  };

  const handleAddFaction = () => {
    if (!newFaction.name.trim()) return;
    setStoryContext(prev => ({
      ...prev,
      factions: [...(prev.factions || []), {
        name: newFaction.name.trim(),
        description: newFaction.description.trim(),
        members: newFaction.members.split(",").map(member => member.trim()).filter(Boolean),
        goals: newFaction.goals.trim(),
      }],
    }));
    setNewFaction({ name: "", description: "", members: "", goals: "" });
  };

  const handleRemoveFaction = (idx) => {
    setStoryContext(prev => ({
      ...prev,
      factions: (prev.factions || []).filter((_, i) => i !== idx),
    }));
  };

  const handleAddItem = () => {
    if (!newItem.name.trim()) return;
    setStoryContext(prev => ({
      ...prev,
      items: [...(prev.items || []), {
        name: newItem.name.trim(),
        description: newItem.description.trim(),
        owner: newItem.owner.trim(),
        significance: newItem.significance.trim(),
      }],
    }));
    setNewItem({ name: "", description: "", owner: "", significance: "" });
  };

  const handleRemoveItem = (idx) => {
    setStoryContext(prev => ({
      ...prev,
      items: (prev.items || []).filter((_, i) => i !== idx),
    }));
  };

  const handleAddSnippet = () => {
    if (!newSnippet.label.trim()) return;
    setStoryContext(prev => ({
      ...prev,
      snippets: [...(prev.snippets || []), {
        label: newSnippet.label.trim(),
        content: newSnippet.content.trim(),
        tags: newSnippet.tags.split(",").map(tag => tag.trim()).filter(Boolean),
      }],
    }));
    setNewSnippet({ label: "", content: "", tags: "" });
  };

  const handleRemoveSnippet = (idx) => {
    setStoryContext(prev => ({
      ...prev,
      snippets: (prev.snippets || []).filter((_, i) => i !== idx),
    }));
  };

  return (
      <div className="storyContextSection">
        <button
          className="contextToggleBtn"
          onClick={onToggle}
        >
          <FaBookOpen />
          Story Bible {storyContext.characters.length > 0 && `(${storyContext.characters.length} characters)`}
          <span className="ragBadge">RAG</span>
          <span className={`contextArrow ${open ? "open" : ""}`}>▼</span>
        </button>

        {open && (
          <div className="contextPanelContent">
            <p className="contextHelpText">
              The AI reads this context with every request to maintain consistency across your story.
            </p>

            {/* Characters */}
            <div className="contextSubSection">
              <div className="contextSubHeader">
                <FaUserFriends /> <span>Characters</span>
                <button className="contextAutoBtn" onClick={onAutoExtract} disabled={aiLoading}>
                  <MdAutoAwesome /> Auto-detect
                </button>
              </div>
              <div className="characterChips">
                {storyContext.characters.map((char, i) => (
                  <div key={i} className="characterChip">
                    <div className="characterChipName">{char.name}</div>
                    {char.description && <div className="characterChipDesc">{char.description}</div>}
                     {char.traits?.length > 0 && (
                       <div className="characterChipTraits">
                         {char.traits.map((t, j) => <span key={j} className="traitTag">{t}</span>)}
                       </div>
                     )}
                     <button className="characterChatBtn" onClick={() => onChatWith(char.name)}>
                       <FaComments /> Chat
                     </button>
                     <button className="characterRemoveBtn" onClick={() => handleRemoveCharacter(i)}>×</button>
                  </div>
                ))}
              </div>
              <div className="addCharacterForm">
                <input
                  placeholder="Name"
                  value={newCharacter.name}
                  onChange={e => setNewCharacter({ ...newCharacter, name: e.target.value })}
                  className="contextInput contextInputSmall"
                />
                <input
                  placeholder="Description"
                  value={newCharacter.description}
                  onChange={e => setNewCharacter({ ...newCharacter, description: e.target.value })}
                  className="contextInput"
                />
                <input
                  placeholder="Traits (comma-separated)"
                  value={newCharacter.traits}
                  onChange={e => setNewCharacter({ ...newCharacter, traits: e.target.value })}
                  className="contextInput"
                />
                <button className="contextAddBtn" onClick={handleAddCharacter}>+ Add</button>
              </div>
            </div>

            {/* Locations */}
            <div className="contextSubSection">
              <div className="contextSubHeader">
                <FaMapMarkerAlt /> <span>Locations</span>
              </div>
              <div className="codexCardGrid">
                {(storyContext.locations || []).map((location, i) => (
                  <div key={`${location.name}-${i}`} className="codexCard codexCardLocation">
                    <strong>{location.name}</strong>
                    {location.description && <p>{location.description}</p>}
                    {location.sensoryDetails && <small><b>Sensory:</b> {location.sensoryDetails}</small>}
                    {location.significance && <small><b>Story role:</b> {location.significance}</small>}
                    <button className="codexRemoveBtn" onClick={() => handleRemoveLocation(i)} aria-label={`Remove ${location.name}`}>×</button>
                  </div>
                ))}
              </div>
              <div className="codexEntryForm">
                <input className="contextInput contextInputSmall" placeholder="Location name" value={newLocation.name} onChange={e => setNewLocation({ ...newLocation, name: e.target.value })} />
                <input className="contextInput" placeholder="Description" value={newLocation.description} onChange={e => setNewLocation({ ...newLocation, description: e.target.value })} />
                <input className="contextInput" placeholder="Sensory details" value={newLocation.sensoryDetails} onChange={e => setNewLocation({ ...newLocation, sensoryDetails: e.target.value })} />
                <input className="contextInput" placeholder="Plot significance" value={newLocation.significance} onChange={e => setNewLocation({ ...newLocation, significance: e.target.value })} />
                <button className="contextAddBtn" onClick={handleAddLocation}>+ Add</button>
              </div>
            </div>

            {/* Factions */}
            <div className="contextSubSection">
              <div className="contextSubHeader">
                <FaUserFriends /> <span>Factions</span>
              </div>
              <div className="codexCardGrid">
                {(storyContext.factions || []).map((faction, i) => (
                  <div key={`${faction.name}-${i}`} className="codexCard codexCardFaction">
                    <strong>{faction.name}</strong>
                    {faction.description && <p>{faction.description}</p>}
                    {faction.members?.length > 0 && <small><b>Members:</b> {faction.members.join(", ")}</small>}
                    {faction.goals && <small><b>Goal:</b> {faction.goals}</small>}
                    <button className="codexRemoveBtn" onClick={() => handleRemoveFaction(i)} aria-label={`Remove ${faction.name}`}>×</button>
                  </div>
                ))}
              </div>
              <div className="codexEntryForm">
                <input className="contextInput contextInputSmall" placeholder="Faction name" value={newFaction.name} onChange={e => setNewFaction({ ...newFaction, name: e.target.value })} />
                <input className="contextInput" placeholder="Description" value={newFaction.description} onChange={e => setNewFaction({ ...newFaction, description: e.target.value })} />
                <input className="contextInput" placeholder="Members (comma-separated)" value={newFaction.members} onChange={e => setNewFaction({ ...newFaction, members: e.target.value })} />
                <input className="contextInput" placeholder="Goals" value={newFaction.goals} onChange={e => setNewFaction({ ...newFaction, goals: e.target.value })} />
                <button className="contextAddBtn" onClick={handleAddFaction}>+ Add</button>
              </div>
            </div>

            {/* Important Items */}
            <div className="contextSubSection">
              <div className="contextSubHeader">
                <MdExplore /> <span>Important Items</span>
              </div>
              <div className="codexCardGrid">
                {(storyContext.items || []).map((item, i) => (
                  <div key={`${item.name}-${i}`} className="codexCard codexCardItem">
                    <strong>{item.name}</strong>
                    {item.description && <p>{item.description}</p>}
                    {item.owner && <small><b>Owner:</b> {item.owner}</small>}
                    {item.significance && <small><b>Story role:</b> {item.significance}</small>}
                    <button className="codexRemoveBtn" onClick={() => handleRemoveItem(i)} aria-label={`Remove ${item.name}`}>×</button>
                  </div>
                ))}
              </div>
              <div className="codexEntryForm">
                <input className="contextInput contextInputSmall" placeholder="Item name" value={newItem.name} onChange={e => setNewItem({ ...newItem, name: e.target.value })} />
                <input className="contextInput" placeholder="Description" value={newItem.description} onChange={e => setNewItem({ ...newItem, description: e.target.value })} />
                <input className="contextInput" placeholder="Owner" value={newItem.owner} onChange={e => setNewItem({ ...newItem, owner: e.target.value })} />
                <input className="contextInput" placeholder="Plot significance" value={newItem.significance} onChange={e => setNewItem({ ...newItem, significance: e.target.value })} />
                <button className="contextAddBtn" onClick={handleAddItem}>+ Add</button>
              </div>
            </div>

            {/* Lore Snippets */}
            <div className="contextSubSection">
              <div className="contextSubHeader">
                <FaBookOpen /> <span>Lore Snippets</span>
              </div>
              <div className="codexCardGrid">
                {(storyContext.snippets || []).map((snippet, i) => (
                  <div key={`${snippet.label}-${i}`} className="codexCard codexCardSnippet">
                    <strong>{snippet.label}</strong>
                    {snippet.content && <p>{snippet.content}</p>}
                    {snippet.tags?.length > 0 && (
                      <div className="codexTags">{snippet.tags.map((tag, tagIdx) => <span key={`${tag}-${tagIdx}`}>{tag}</span>)}</div>
                    )}
                    <button className="codexRemoveBtn" onClick={() => handleRemoveSnippet(i)} aria-label={`Remove ${snippet.label}`}>×</button>
                  </div>
                ))}
              </div>
              <div className="codexEntryForm codexSnippetForm">
                <input className="contextInput contextInputSmall" placeholder="Snippet label" value={newSnippet.label} onChange={e => setNewSnippet({ ...newSnippet, label: e.target.value })} />
                <textarea className="contextInput contextTextarea" placeholder="Lore, research, or a fact the AI should remember" rows={2} value={newSnippet.content} onChange={e => setNewSnippet({ ...newSnippet, content: e.target.value })} />
                <input className="contextInput" placeholder="Tags (comma-separated)" value={newSnippet.tags} onChange={e => setNewSnippet({ ...newSnippet, tags: e.target.value })} />
                <button className="contextAddBtn" onClick={handleAddSnippet}>+ Add</button>
              </div>
            </div>

            {/* World Rules */}
            <div className="contextSubSection">
              <div className="contextSubHeader">
                <FaGlobeAmericas /> <span>World Rules</span>
              </div>
              <div className="worldRulesList">
                {storyContext.worldRules.map((rule, i) => (
                  <div key={i} className="worldRuleChip">
                    <span>{rule}</span>
                    <button onClick={() => handleRemoveWorldRule(i)}>×</button>
                  </div>
                ))}
              </div>
              <div className="addWorldRuleRow">
                <input
                  placeholder="e.g., Magic costs life energy"
                  value={newWorldRule}
                  onChange={e => setNewWorldRule(e.target.value)}
                  className="contextInput"
                  onKeyDown={e => e.key === "Enter" && handleAddWorldRule()}
                />
                <button className="contextAddBtn" onClick={handleAddWorldRule}>+ Add</button>
              </div>
            </div>

            {/* Tone & Style */}
            <div className="contextSubSection">
              <div className="contextSubHeader">
                <MdBrush /> <span>Tone & Style</span>
              </div>
              <input
                className="contextInput"
                placeholder="Story tone (e.g., Dark fantasy with dry humor)"
                value={storyContext.tone}
                onChange={e => setStoryContext({ ...storyContext, tone: e.target.value })}
              />
              <textarea
                className="contextInput contextTextarea"
                placeholder="Author style guide (e.g., Write like Brandon Sanderson — detailed magic systems, epic scale, witty dialogue)"
                value={storyContext.authorStyleGuide}
                onChange={e => setStoryContext({ ...storyContext, authorStyleGuide: e.target.value })}
                rows={2}
              />
            </div>

            {/* Plot Summary */}
            <div className="contextSubSection">
              <div className="contextSubHeader">
                <MdAccountTree /> <span>Plot Summary (Running)</span>
              </div>
              <textarea
                className="contextInput contextTextarea"
                placeholder="Brief summary of what has happened so far in the story..."
                value={storyContext.plotSummary}
                onChange={e => setStoryContext({ ...storyContext, plotSummary: e.target.value })}
                rows={3}
              />
            </div>
          </div>
        )}
      </div>
  );
}
