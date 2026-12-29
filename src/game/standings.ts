export interface StandingInput {
  id: string;
  name: string;
  finished: boolean;
  finishTime: number | null;
  progress: number;
  penalty: number;
}

export interface Standing {
  id: string;
  name: string;
  position: number;
  finished: boolean;
  finishTime: number | null;
  progress: number;
  gap: number;
  photoFinish: boolean;
}

export function rankStandings(racers: StandingInput[]): Standing[] {
  const ordered = racers.slice().sort((a, b) => {
    if (a.finished && b.finished) {
      const timeA = (a.finishTime ?? Infinity) + a.penalty;
      const timeB = (b.finishTime ?? Infinity) + b.penalty;
      if (timeA !== timeB) return timeA - timeB;
      return a.id.localeCompare(b.id);
    }
    if (a.finished) return -1;
    if (b.finished) return 1;
    if (b.progress !== a.progress) return b.progress - a.progress;
    return a.id.localeCompare(b.id);
  });

  const leader = ordered[0];
  return ordered.map((racer, index) => {
    const previous = ordered[index - 1];
    const time = racer.finished ? (racer.finishTime ?? 0) + racer.penalty : null;
    const previousTime = previous?.finished ? (previous.finishTime ?? 0) + previous.penalty : null;
    const photoFinish = Boolean(
      racer.finished && previous?.finished && time !== null && previousTime !== null && Math.abs(time - previousTime) <= 0.05,
    );
    let gap = 0;
    if (leader && racer.id !== leader.id) {
      if (racer.finished && leader.finished && time !== null) {
        gap = time - ((leader.finishTime ?? 0) + leader.penalty);
      } else {
        gap = Math.max(0, leader.progress - racer.progress);
      }
    }
    return {
      id: racer.id,
      name: racer.name,
      position: index + 1,
      finished: racer.finished,
      finishTime: time,
      progress: racer.progress,
      gap,
      photoFinish,
    };
  });
}
