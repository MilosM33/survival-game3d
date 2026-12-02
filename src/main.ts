import { Game } from './game/game';

const canvas = document.getElementById('game') as HTMLCanvasElement;

// Let the loading screen paint before the islands are generated.
requestAnimationFrame(() => {
  setTimeout(() => {
    const game = new Game(canvas);
    (window as any).__stranded = game;
    game.showTitle();
    game.start();
  }, 30);
});
