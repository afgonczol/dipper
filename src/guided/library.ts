/**
 * Guided sessions are plain text: one spoken line per paragraph, and a number
 * in brackets for how long the silence after it should be compared with the
 * others. The silences stretch or shrink to fit whatever length you choose.
 */
export interface Guide {
  id: string;
  name: string;
  about: string;
  minutes: number;
  text: string;
}

export const GUIDES: Guide[] = [
  {
    id: 'arrive',
    name: 'Arriving',
    about: 'A simple first sit, following the breath.',
    minutes: 10,
    text: `Find a way of sitting that feels steady. Let your hands rest wherever they fall. [2]
If it's comfortable, close your eyes. [2]
Take one slow breath in, and let it go with a sigh. [2]
Now let the breath go back to its own pace. You don't have to run it. [3]
Notice where you feel it most clearly. The nose, the chest, or the belly. Pick one, and stay there. [5]
Feel the whole of one breath in. And the whole of one breath out. [6]
At some point your mind will wander off. That isn't a mistake. Noticing it is the practice. [6]
When you find you've gone, just come back to the next breath. No need to hurry. [8]
See if you can catch the small pause at the end of the out-breath. [8]
If your shoulders have crept up, let them drop. Soften the jaw. [8]
Still here. Still breathing. Come back as many times as you need to. [10]
Let your attention widen, to take in the whole body sitting. [6]
Feel your weight. Hear the sounds around you. [4]
When you're ready, move your fingers and your toes, and open your eyes. [1]`,
  },
  {
    id: 'scan',
    name: 'Body scan',
    about: 'Attention moves slowly from the feet to the top of the head.',
    minutes: 15,
    text: `Sit or lie down, and let the ground take your weight. [2]
Bring your attention all the way down to your feet. Notice whatever is there. Warmth, pressure, or nothing much. [6]
Let your attention move into your ankles and your lower legs. [6]
Your knees. The backs, the sides, the kneecaps. [5]
Your thighs, resting heavy. [5]
Your hips and the base of your spine. If you find any holding there, see if it will ease by a tenth. [6]
Your belly, rising and falling. Let it be soft. [6]
Your lower back. Then your middle back. Then the space between your shoulder blades. [7]
Your chest. Perhaps you can feel your heart. [6]
Your hands. Each finger. The palms. [5]
Your forearms, your elbows, your upper arms. [5]
Your shoulders. Let them slide down, away from your ears. [6]
Your neck and your throat. [5]
Your jaw. Let your teeth part a little. Let your tongue rest. [6]
Your eyes, and the small muscles around them. Your forehead, growing smooth. [6]
The top of your head. [4]
Now feel the body as one thing, all of it at once, breathing. [9]
Rest here for a while. [9]
Begin to stretch a little, in whatever way feels good. Then open your eyes. [1]`,
  },
  {
    id: 'count',
    name: 'Counting breaths',
    about: 'A clear task for a busy mind.',
    minutes: 10,
    text: `Sit upright, but not stiff. Close your eyes, or rest them on one spot. [2]
Let the breath settle. [3]
On your next out-breath, count one, silently. On the one after that, two. [4]
Keep going up to ten. Then start again at one. [8]
If you lose count, or find yourself at seventeen, go back to one. That's all there is to it. [10]
The number is only a light touch. Most of your attention stays on the breath. [10]
Notice if you're counting ahead of the breath. Let the breath lead. [10]
Going back to one isn't failing. It's the repetition that builds the muscle. [10]
Now drop the numbers, and just follow the breath without them. [10]
Notice whether anything is quieter than when you began. [5]
Take a deeper breath, and open your eyes. [1]`,
  },
  {
    id: 'listen',
    name: 'Open listening',
    about: 'Sound as the thing to rest on. Good with the soundscape turned low.',
    minutes: 10,
    text: `Settle in, and let your eyes close. [2]
For this one, there's nothing to do with the breath. We're only going to listen. [3]
Let sounds come to you. You don't have to go out and get them. [6]
Notice the closest sound. [6]
Now the furthest one you can hear. [7]
You may find yourself naming them. A car. A pipe. See if you can hear the sound before the name. [9]
Sounds start, and change, and stop. Notice the stopping. [9]
If a thought turns up, treat it the same way. It's one more thing passing through. [10]
There's a quiet that all of it happens in. See if you can hear that too. [11]
Let everything be as loud or as soft as it is. [8]
Come back to the room. Feel your seat, and your hands. Open your eyes. [1]`,
  },
  {
    id: 'kind',
    name: 'Kindness',
    about: 'Wishing people well, starting with someone easy.',
    minutes: 12,
    text: `Get comfortable, and take a couple of easy breaths. [3]
Bring to mind someone who is easy to care about. A friend, a child, even a dog. [4]
Picture them on an ordinary day. Let yourself feel glad they exist. [5]
Wish them well, in these words or your own. May you be safe. May you be well. May you be at ease. [8]
Say it again, slowly, as if you mean it. [8]
Now turn the same wish toward yourself. It may feel strange. That's fine. [3]
May I be safe. May I be well. May I be at ease. [9]
Think of someone you barely know. A neighbour, or a person who served you coffee. They have a whole life too. [4]
May you be safe. May you be well. May you be at ease. [8]
If you like, try someone who is a little difficult. Not the hardest person. Just a little. [4]
May you be safe. May you be well. May you be at ease. [8]
Now let it spread. Everyone in the building. The street. The town. [6]
May all of us be at ease. [8]
Notice how your chest feels. Then, in your own time, open your eyes. [1]`,
  },
  {
    id: 'note',
    name: 'Noting thoughts',
    about: 'Watch thinking happen, without getting pulled in.',
    minutes: 12,
    text: `Sit down as you are. There's nothing to fix first. [2]
Rest your attention on your breath for a moment. [5]
Now, when something pulls you away, give it a quiet label. Thinking. Planning. Remembering. Then come back. [7]
Use a gentle voice for the label. You're a birdwatcher, not a judge. [8]
If it's a feeling in the body, you can say, tightness. Or itching. Or warm. [9]
If you can't find the word, say, noticing. That will do. [10]
See whether the thought is still there once you've named it. [10]
Some thoughts come back over and over. Name them each time, as if it's the first. [11]
You don't have to believe any of them right now. You don't have to argue either. [10]
Let the labels go, and sit with whatever is here. [9]
Take a fuller breath. Open your eyes when you want to. [1]`,
  },
  {
    id: 'night',
    name: 'Winding down',
    about: 'For the last thing before bed. It ends without a call to get up.',
    minutes: 15,
    text: `Lie down, and let the day be over. [3]
Whatever is unfinished can stay unfinished until morning. [5]
Breathe in gently. Breathe out for a little longer than you breathed in. [6]
And again. A soft breath in. A long, slow breath out. [8]
Let your feet grow heavy. [6]
Let your legs grow heavy, and sink. [7]
Your hands are heavy. Your arms are heavy. [8]
Your back spreads out, and the bed holds all of it. [9]
Your face is smooth. There's nobody to make a face for. [9]
If your mind is busy, let it talk. You don't have to listen to every word. [10]
Imagine a stone at the bottom of a river. The water goes by above. The stone stays where it is. [12]
Nothing to do. Nowhere to be. [14]
Just this breath. And the next. [16]
Let yourself rest now. [16]`,
  },
  {
    id: 'reset',
    name: 'Three-minute reset',
    about: 'Between meetings, or before something hard.',
    minutes: 3,
    text: `Stop where you are. Put both feet on the floor. [1]
Ask yourself what's going on right now. Thoughts, feelings, body. Just take stock. [5]
Now narrow down to one thing. The breath, low in the belly. [6]
In, and out. Let each one finish before the next begins. [8]
Now widen out again. Feel your whole body, from your feet to your face. [6]
Carry that with you into whatever comes next. [1]`,
  },
];

export interface Line {
  text: string;
  /** Relative length of the silence that follows. */
  rest: number;
}

export function parseScript(text: string): Line[] {
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = /^(.*?)\s*\[(\d+(?:\.\d+)?)\]$/.exec(line);
      return match ? { text: match[1], rest: Number(match[2]) } : { text: line, rest: 5 };
    })
    .filter((line) => line.text);
}
