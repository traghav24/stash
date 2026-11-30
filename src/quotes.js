// Short quotes the dog shares when you hover over it. Old, public-domain voices,
// picked to be calm, kind and a little nudging, never preachy.
export const QUOTES = [
  ["Well begun is half done.", "Aristotle"],
  ["We are what we repeatedly do.", "Aristotle (via Will Durant)"],
  ["The journey of a thousand miles begins with one step.", "Lao Tzu"],
  ["Nature does not hurry, yet everything is accomplished.", "Lao Tzu"],
  ["Do the difficult things while they are easy.", "Lao Tzu"],
  ["It does not matter how slowly you go as long as you do not stop.", "Confucius"],
  ["Real knowledge is to know the extent of one's ignorance.", "Confucius"],
  ["No man ever steps in the same river twice.", "Heraclitus"],
  ["We suffer more often in imagination than in reality.", "Seneca"],
  ["Begin at once to live.", "Seneca"],
  ["While we wait for life, life passes.", "Seneca"],
  ["Luck is what happens when preparation meets opportunity.", "Seneca"],
  ["You have power over your mind, not outside events.", "Marcus Aurelius"],
  ["Waste no more time arguing what a good person should be. Be one.", "Marcus Aurelius"],
  ["The happiness of your life depends on the quality of your thoughts.", "Marcus Aurelius"],
  ["Very little is needed to make a happy life.", "Marcus Aurelius"],
  ["First say to yourself what you would be; then do what you have to do.", "Epictetus"],
  ["No great thing is created suddenly.", "Epictetus"],
  ["Wealth consists not in having great possessions, but in having few wants.", "Epictetus"],
  ["What you seek is seeking you.", "Rumi"],
  ["Be a lamp, or a lifeboat, or a ladder.", "Rumi"],
  ["Do what you can, with what you have, where you are.", "Theodore Roosevelt"],
  ["Comparison is the thief of joy.", "Theodore Roosevelt"],
  ["The secret of getting ahead is getting started.", "Mark Twain (attributed)"],
  ["Kindness is the language the deaf can hear and the blind can see.", "Mark Twain (attributed)"],
  ["Lost time is never found again.", "Benjamin Franklin"],
  ["Well done is better than well said.", "Benjamin Franklin"],
  ["Energy and persistence conquer all things.", "Benjamin Franklin"],
  ["Go confidently in the direction of your dreams.", "Henry David Thoreau"],
  ["It's not what you look at that matters, it's what you see.", "Henry David Thoreau"],
  ["Our life is frittered away by detail. Simplify, simplify.", "Henry David Thoreau"],
  ["Adopt the pace of nature: her secret is patience.", "Ralph Waldo Emerson"],
  ["Write it on your heart that every day is the best day in the year.", "Ralph Waldo Emerson"],
  ["The only person you are destined to become is the person you decide to be.", "Ralph Waldo Emerson (attributed)"],
  ["Keep your face always toward the sunshine.", "Walt Whitman"],
  ["I am large, I contain multitudes.", "Walt Whitman"],
  ["Hope is the thing with feathers.", "Emily Dickinson"],
  ["Forever is composed of nows.", "Emily Dickinson"],
  ["Dwell in possibility.", "Emily Dickinson"],
  ["Be yourself; everyone else is already taken.", "Oscar Wilde (attributed)"],
  ["We are all in the gutter, but some of us are looking at the stars.", "Oscar Wilde"],
  ["Whatever you can do, or dream you can, begin it.", "Goethe (attributed)"],
  ["Nothing is worth more than this day.", "Goethe"],
  ["Magic is believing in yourself.", "Goethe (attributed)"],
  ["Be patient toward all that is unsolved in your heart.", "Rainer Maria Rilke"],
  ["Let everything happen to you: beauty and terror. Just keep going.", "Rainer Maria Rilke"],
  ["Little by little, one travels far.", "J.R.R. Tolkien (proverb)"],
  ["Not all those who wander are lost.", "J.R.R. Tolkien"],
  ["Rest is not idleness.", "John Lubbock"],
  ["Small deeds done are better than great deeds planned.", "Peter Marshall"],
  ["Act as if what you do makes a difference. It does.", "William James"],
  ["Begin, be bold, and venture to be wise.", "Horace"],
  ["Seize the day.", "Horace"],
  ["Drop by drop is the water pot filled.", "The Buddha (Dhammapada)"],
  ["Peace comes from within.", "The Buddha (attributed)"],
  ["A smooth sea never made a skilled sailor.", "Proverb"],
  ["The best time to plant a tree was twenty years ago. The second best is now.", "Proverb"],
  ["Fall seven times, stand up eight.", "Japanese proverb"],
  ["Even monkeys fall from trees.", "Japanese proverb"],
  ["Slow progress is still progress.", "Proverb"],
];

// What to show on a hover: one of your Pinterest pins (most of the time, if the board
// is linked) or a built-in quote. Nothing you've seen recently, even across restarts.
const KEY = "stash-recent-quotes";
const PIN_KEY = "stash-recent-pins";
const recall = (key) => {
  try {
    return JSON.parse(localStorage.getItem(key)) || [];
  } catch {
    return [];
  }
};
const keep = (key, list) => {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {}
};

export function nextQuote(pins = [], mix = 0.7) {
  if (pins.length && Math.random() < mix) {
    const recent = recall(PIN_KEY);
    const fresh = pins.filter((p) => !recent.includes(p.id));
    const pin = (fresh.length ? fresh : pins)[Math.floor(Math.random() * (fresh.length || pins.length))];
    keep(PIN_KEY, [pin.id, ...recent].slice(0, Math.max(1, Math.floor(pins.length * 0.75))));
    return { pin: pin.file, link: pin.link || null, title: pin.title && pin.title.trim() ? pin.title.trim() : null };
  }
  const recent = recall(KEY);
  const fresh = QUOTES.map((q, i) => i).filter((i) => !recent.includes(i));
  const pool = fresh.length ? fresh : QUOTES.map((q, i) => i);
  const i = pool[Math.floor(Math.random() * pool.length)];
  keep(KEY, [i, ...recent].slice(0, 40));
  return { text: QUOTES[i][0], by: QUOTES[i][1] };
}
