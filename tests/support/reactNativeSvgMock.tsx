import { Text, View, type TextProps, type ViewProps } from 'react-native';

/**
 * Shared Jest stub for `react-native-svg`, so no suite loads its native views.
 *
 * Each stubbed primitive renders a plain `View` with every prop spread through,
 * which is what makes `.props.d`, `.props.stroke`, `.props.fill` and
 * `.props.strokeWidth` inspectable from a test. SVG `Text` renders React
 * Native's `Text` instead, because the renderer reports any raw string created
 * outside a text host ("Text strings must be rendered within a <Text>
 * component"), and a numeral is exactly such a string (issue #80).
 *
 * Following the `expoSqliteMock` stance, the module **throws on drift**: any
 * export the diagrams do not use raises rather than resolving to `undefined`, so
 * reaching for a new primitive is a red test instead of a silent no-op that
 * renders nothing. The mock holds no mutable state, so it needs no reset.
 */

type SvgProps = ViewProps & Record<string, unknown>;

function svgPrimitive(name: string) {
  const Primitive = (props: SvgProps) => <View {...props} />;
  Primitive.displayName = `MockSvg${name}`;

  return Primitive;
}

function SvgText(props: TextProps & Record<string, unknown>) {
  return <Text {...props} />;
}
SvgText.displayName = 'MockSvgText';

const stubs: Record<string, unknown> = {
  __esModule: true,
  default: svgPrimitive('Svg'),
  Svg: svgPrimitive('Svg'),
  Path: svgPrimitive('Path'),
  G: svgPrimitive('G'),
  Text: SvgText,
};

/**
 * Property names a module namespace is probed with by the module system and the
 * test runner rather than by application code. They must answer `undefined`
 * instead of throwing, or requiring the module would fail before any suite runs.
 */
const INTEROP_KEYS = new Set([
  'then',
  '$$typeof',
  'nodeType',
  'toJSON',
  'asymmetricMatch',
  '_isMockFunction',
]);

export const reactNativeSvgMockModule: Record<string, unknown> = new Proxy(
  stubs,
  {
    get(target, property, receiver) {
      if (typeof property === 'symbol' || INTEROP_KEYS.has(property)) {
        return Reflect.get(target, property, receiver) as unknown;
      }

      if (!(property in target)) {
        throw new Error(
          `react-native-svg mock: ${property} is not stubbed`,
        );
      }

      return Reflect.get(target, property, receiver) as unknown;
    },
  },
);
