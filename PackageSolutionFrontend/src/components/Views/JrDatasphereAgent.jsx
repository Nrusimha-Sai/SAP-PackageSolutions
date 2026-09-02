import { DatasphereAgentView } from '../../features/datasphere-agent';

/**
 * View wrapper — keeps the existing PackageSolution routing/view system intact.
 * The full Datasphere Agent functionality lives in the feature module.
 */
const JrDatasphereAgent = ({ sharedFile, setSharedFile, collapseSidebar }) => (
  <DatasphereAgentView sharedFile={sharedFile} setSharedFile={setSharedFile} collapseSidebar={collapseSidebar} />
);


export default JrDatasphereAgent;
