import { useParams } from 'react-router-dom';
import { WithProject } from '../components/common';
import { PageTitle } from '../components/ui';
import { ConstructionLists, Matrices } from './engineering';
import { Projects } from './projects';

/** Cadastro do projeto e documentos da engenharia que alimentam os demais módulos. */
export function Engineering() {
  const { tab = '' } = useParams();
  return <><PageTitle title="Projetos e Engenharia" text="Cadastro de projetos, contratos e lotes, lista de construção e matrizes de embalagem." base="/projetos" tabs={[['', 'Projetos'], ['lista', 'Lista de construção'], ['matrizes', 'Matrizes de embalagem']]} />
    {tab === 'lista' || tab === 'matrizes' ? <WithProject>{() => (tab === 'lista' ? <ConstructionLists /> : <Matrices />)}</WithProject> : <Projects />}</>;
}
