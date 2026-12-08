/** Soft toy-shop lighting + a tiny local environment map (no network HDR). */
import { Environment, Lightformer } from '@react-three/drei';

export function SceneLights() {
  return (
    <>
      <ambientLight intensity={0.55} />
      <hemisphereLight args={['#FFF8EE', '#D9C9B8', 0.6]} />
      <directionalLight position={[3, 5, 4]} intensity={1.1} />
      <directionalLight position={[-4, 3, -2]} intensity={0.35} />
      <Environment resolution={64} frames={1}>
        <Lightformer form="rect" intensity={1.2} color="#FFFFFF" position={[0, 4, 3]} scale={[6, 2, 1]} />
        <Lightformer form="rect" intensity={0.8} color="#E8B9C9" position={[-4, 1, 1]} rotation-y={Math.PI / 2} scale={[4, 2, 1]} />
        <Lightformer form="rect" intensity={0.8} color="#C8B8E0" position={[4, 1, 1]} rotation-y={-Math.PI / 2} scale={[4, 2, 1]} />
      </Environment>
    </>
  );
}
