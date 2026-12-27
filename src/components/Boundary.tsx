import { Component, type ReactNode } from 'react';
import { Button } from './ui';

/** Falha em uma tela não derruba o sistema: o menu continua e a pessoa pode tentar de novo. */
export class Boundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: Error) { console.error(e); }
  render() {
    if (!this.state.failed) return this.props.children;
    return <div className="panel p-8 text-center" role="alert"><p className="mb-1 font-semibold">Esta tela encontrou um erro.</p><p className="mb-4 text-muted">Nada foi perdido. Atualize a página; se o erro voltar, envie um print ao administrador.</p><Button variant="primary" onClick={() => location.reload()}>Atualizar a página</Button></div>;
  }
}
