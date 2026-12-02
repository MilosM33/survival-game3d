import * as THREE from 'three';
import { heldModel, LOWPOLY } from '../world/models';
import { item } from './items';

/** The item in the player's hand, rendered attached to the camera, with a swing animation. */
export class ViewModel {
  group = new THREE.Group();
  private current = '';
  private mesh: THREE.Mesh | null = null;
  private swingT = 0;
  private sway = 0;
  torchLight: THREE.PointLight;
  private flame: THREE.Mesh;
  private iconSprite: THREE.Sprite | null = null;

  constructor(camera: THREE.Camera) {
    camera.add(this.group);
    this.group.position.set(0.32, -0.32, -0.55);
    this.group.scale.setScalar(0.7);
    this.torchLight = new THREE.PointLight(0xffa040, 0, 18, 1.5);
    this.torchLight.position.set(0.3, 0.1, -0.5);
    camera.add(this.torchLight);
    this.flame = new THREE.Mesh(new THREE.ConeGeometry(0.06, 0.2, 5), new THREE.MeshBasicMaterial({ color: new THREE.Color(0xffb040).multiplyScalar(2.4) }));
    this.flame.position.set(0, 0.48, 0);
    this.flame.visible = false;
  }

  set(id: string | null) {
    const key = id ?? '';
    if (key === this.current) return;
    this.current = key;
    if (this.mesh) { this.group.remove(this.mesh); this.mesh = null; }
    if (this.iconSprite) { this.group.remove(this.iconSprite); this.iconSprite = null; }
    this.flame.removeFromParent();
    if (!id) return;
    const geo = heldModel(id);
    if (geo) {
      this.mesh = new THREE.Mesh(geo, LOWPOLY);
      this.mesh.rotation.set(-0.25, 0.3, 0.15);
      this.group.add(this.mesh);
      if (id === 'torch') { this.mesh.add(this.flame); this.flame.visible = true; }
    } else {
      // generic held object: a small emoji sprite
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const ctx = c.getContext('2d')!;
      ctx.font = '48px serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(item(id).icon, 32, 36);
      const tex = new THREE.CanvasTexture(c);
      tex.colorSpace = THREE.SRGBColorSpace;
      this.iconSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false }));
      this.iconSprite.scale.setScalar(0.18);
      this.iconSprite.position.set(0, 0.05, 0);
      this.group.add(this.iconSprite);
    }
  }

  swing() {
    if (this.swingT <= 0) this.swingT = 1;
  }

  update(dt: number, moving: boolean, torchLit: boolean, t: number) {
    this.sway += dt * (moving ? 8 : 1.5);
    const k = moving ? 0.02 : 0.006;
    this.group.position.set(0.32 + Math.sin(this.sway * 0.5) * k, -0.32 + Math.abs(Math.cos(this.sway * 0.5)) * k, -0.55);
    if (this.swingT > 0) {
      this.swingT = Math.max(0, this.swingT - dt * 3.2);
      const s = Math.sin((1 - this.swingT) * Math.PI);
      this.group.rotation.set(-s * 1.2, s * 0.3, 0);
    } else this.group.rotation.set(0, 0, 0);
    this.torchLight.intensity = torchLit ? 7 + Math.sin(t * 18) * 1.5 + Math.sin(t * 7) * 1 : 0;
    if (this.flame.visible) this.flame.scale.set(1, 1 + Math.sin(t * 20) * 0.2, 1);
  }
}
