import { PlaceholderScreen } from '../../components/PlaceholderScreen';
import { strings } from '../../strings';

export default function Today() {
  return <PlaceholderScreen title={strings.tabs.today.title} body={strings.placeholder.body} />;
}
