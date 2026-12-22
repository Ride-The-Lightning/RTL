import { mockActionsData } from '../shared/test-helpers/test-data';
import { APICallStatusEnum } from '../shared/services/consts-enums-functions';

import { initRootState } from './rtl.state';
import { RootReducer } from './rtl.reducers';
import { resetRootStore, setApplicationSettings, setNodeData, setSelectedNodeSettings, updateRootAPICallStatus } from './rtl.actions';
import { authorizedStatus, loginStatus, rootAPIUrl, rootAppConfig, rootNodeData, rootSelNodeAndNodeData, rootSelectedNode } from './rtl.selector';

describe('RTL reducer', () => {
  describe('default action', () => {
    it('should return initial state', () => {
      const newState = RootReducer(initRootState, { type: 'VOID' });
      expect(newState).toEqual(initRootState);
    });
  });

  describe('updateRootAPICallStatus', () => {
    it('should update an existing API call status without mutating previous state', () => {
      const state = JSON.parse(JSON.stringify(initRootState));
      const newState = RootReducer(state, updateRootAPICallStatus({
        payload: {
          action: 'Login',
          status: APICallStatusEnum.ERROR,
          statusCode: '401',
          message: 'Invalid password',
          URL: '/api/authenticate',
          filePath: ''
        }
      }));

      expect(newState.apisCallStatus.Login).toEqual({
        status: APICallStatusEnum.ERROR,
        statusCode: '401',
        message: 'Invalid password',
        URL: '/api/authenticate',
        filePath: ''
      });
      expect(newState.apisCallStatus.IsAuthorized).toEqual(state.apisCallStatus.IsAuthorized);
      expect(state.apisCallStatus.Login.status).toBe(APICallStatusEnum.UN_INITIATED);
    });

    it('should add a new API call status entry for a dynamic action key', () => {
      const newState = RootReducer(initRootState, updateRootAPICallStatus({
        payload: { action: 'FetchRTLConfig', status: APICallStatusEnum.COMPLETED }
      }));

      expect(newState.apisCallStatus.FetchRTLConfig.status).toBe(APICallStatusEnum.COMPLETED);
      expect(newState.apisCallStatus.Login.status).toBe(APICallStatusEnum.UN_INITIATED);
    });

    it('should leave apisCallStatus unchanged when payload.action is empty', () => {
      const newState = RootReducer(initRootState, updateRootAPICallStatus({
        payload: { action: '', status: APICallStatusEnum.COMPLETED }
      }));

      expect(newState.apisCallStatus).toEqual(initRootState.apisCallStatus);
    });
  });

  describe('Action Reset Root Store', () => {
    it('should reset root store with new selected node while preserving appConfig and apisCallStatus', () => {
      const customAppConfig = { ...initRootState.appConfig, enable2FA: true, selectedNodeIndex: 2 };
      const populatedState = {
        ...initRootState,
        apiURL: '/api/lnd',
        apisCallStatus: {
          ...initRootState.apisCallStatus,
          Login: { status: APICallStatusEnum.COMPLETED }
        },
        appConfig: customAppConfig,
        nodeData: { identity_pubkey: '02abc', alias: 'alice' }
      };

      const newState = RootReducer(populatedState, resetRootStore({ payload: mockActionsData.setSelectedNode }));

      expect(newState.selNode.settings.themeMode).toBe('NIGHT');
      expect(newState.selNode.settings.themeColor).toBe('TEAL');
      expect(newState.selNode.settings.userPersona).toBe('MERCHANT');
      expect(newState.selNode.lnImplementation).toEqual('LND');
      expect(newState.appConfig).toEqual(customAppConfig);
      expect(newState.apisCallStatus.Login.status).toBe(APICallStatusEnum.COMPLETED);
      expect(newState.nodeData).toEqual({});
      expect(newState.apiURL).toBe('');
    });
  });

  describe('setSelectedNodeSettings', () => {
    it('should replace selNode without changing other slices', () => {
      const populated = { ...initRootState, nodeData: { alias: 'kept' } };
      const newState = RootReducer(populated, setSelectedNodeSettings({ payload: mockActionsData.setSelectedNode }));

      expect(newState.selNode).toEqual(mockActionsData.setSelectedNode);
      expect(newState.nodeData).toEqual({ alias: 'kept' });
    });
  });

  describe('setNodeData', () => {
    it('should update nodeData', () => {
      const nodeData = { identity_pubkey: '03deadbeef', alias: 'bob', testnet: true };
      const newState = RootReducer(initRootState, setNodeData({ payload: nodeData }));

      expect(newState.nodeData).toEqual(nodeData);
    });
  });

  describe('setApplicationSettings', () => {
    it('should update appConfig', () => {
      const updatedConfig = { ...initRootState.appConfig, enable2FA: true, allowPasswordUpdate: false, selectedNodeIndex: 3 };
      const newState = RootReducer(initRootState, setApplicationSettings({ payload: updatedConfig }));

      expect(newState.appConfig).toEqual(updatedConfig);
    });
  });

  describe('RTL selectors', () => {
    it('should project slices from RootState', () => {
      const state = {
        ...initRootState,
        apiURL: '/api/lnd',
        nodeData: { alias: 'alice', identity_pubkey: '02aaa' },
        apisCallStatus: {
          Login: { status: APICallStatusEnum.COMPLETED },
          IsAuthorized: { status: APICallStatusEnum.ERROR, message: 'Denied' }
        }
      };

      expect(rootAPIUrl.projector(state)).toBe('/api/lnd');
      expect(rootSelectedNode.projector(state)).toBe(state.selNode);
      expect(rootAppConfig.projector(state)).toBe(state.appConfig);
      expect(rootNodeData.projector(state)).toEqual({ alias: 'alice', identity_pubkey: '02aaa' });
      expect(loginStatus.projector(state)).toEqual({ status: APICallStatusEnum.COMPLETED });
      expect(authorizedStatus.projector(state)).toEqual({ status: APICallStatusEnum.ERROR, message: 'Denied' });
      expect(rootSelNodeAndNodeData.projector(state)).toEqual({ nodeDate: state.nodeData, selNode: state.selNode });
    });
  });
});
